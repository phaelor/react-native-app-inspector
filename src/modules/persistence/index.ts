import type { PersistenceAdapter } from '../../core/types';
import { markQuiet } from '../../core/quiet';
import {
  SESSION_TTL_MS,
  isEmptySession,
  parseSession,
  serializeSession,
  type ParsedSession,
  type PersistReason,
  type SessionInput,
} from './format';

export type { PersistenceAdapter };
export {
  toPersistedSession,
  type ParsedSession,
  type PersistedSession,
  type PersistReason,
  type SessionInput,
} from './format';

const KEY = '@app-inspector/last-session';
const LOAD_TIMEOUT_MS = 5000;
const WRITE_TIMEOUT_MS = 10_000;
const CHECKPOINT_FIRST_MS = 2000;
const CHECKPOINT_MS = 30_000;
// Performance samples and socket counters change every second; on their own
// they are not worth a write more often than this.
const MINOR_WRITE_MS = 120_000;
// Face ID, permission dialogs and the share sheet fire lifecycle saves in bursts.
const LIFECYCLE_MIN_GAP_MS = 2000;
const FAILURES_BEFORE_BACKOFF = 3;
const BACKOFF_MS = 300_000;
// How long after a save the inspector must not report problems it caused.
const QUIET_MS = 3000;

type TimerHandle = ReturnType<typeof setTimeout>;

// What the last write covered. Slices that change on every performance sample
// (performance, screens) are left out: they must not count as a change.
interface Written {
  events: SessionInput['events'];
  network: SessionInput['network'];
  logs: SessionInput['logs'];
  pushes: SessionInput['pushes'];
  sockets: SessionInput['sockets'];
  startup: SessionInput['startup'];
  device: SessionInput['device'];
  performance: SessionInput['performance'];
}

function coverage(input: SessionInput): Written {
  return {
    events: input.events,
    network: input.network,
    logs: input.logs,
    pushes: input.pushes,
    sockets: input.sockets,
    startup: input.startup,
    device: input.device,
    performance: input.performance,
  };
}

function sameContent(a: Written, b: Written): boolean {
  return (
    a.events === b.events &&
    a.network === b.network &&
    a.logs === b.logs &&
    a.pushes === b.pushes &&
    // Traffic only moves counters; a new state also writes a timeline row.
    a.sockets?.length === b.sockets?.length &&
    a.startup === b.startup &&
    a.device === b.device
  );
}

/** `off` until a load starts; `none` means nothing usable was stored. */
export type PreviousSessionStatus =
  'off' | 'loading' | 'none' | 'unreadable' | 'ready';

export interface SessionPersistenceOptions {
  key?: string;
  now?: () => number;
  setTimeout?: (callback: () => void, ms: number) => TimerHandle;
  clearTimeout?: (handle: TimerHandle) => void;
  /** Id of the running session; a stored session with this id is not "previous". */
  getSessionId?: () => string;
  /** The session to save, read at the moment of each save. */
  read?: () => SessionInput | null;
  onStatusChange?: () => void;
}

/**
 * Persists the inspector session so it can be inspected after a crash or a
 * relaunch. Saving is best-effort and never throws into the caller.
 *
 * The previous session is read once, and parsed once shortly after (or on the
 * first request for it), so startup does not pay for parsing.
 */
export class SessionPersistence {
  private readonly adapter: PersistenceAdapter;
  private readonly key: string;
  private readonly now: () => number;
  private readonly setTimer: (callback: () => void, ms: number) => TimerHandle;
  private readonly clearTimer: (handle: TimerHandle) => void;
  private readonly getSessionId: () => string;
  private readonly read: () => SessionInput | null;
  private readonly onStatusChange: () => void;

  private status: PreviousSessionStatus = 'off';
  private raw: string | null = null;
  private previous: ParsedSession | null = null;
  private parseTimer: TimerHandle | null = null;
  private loadStarted = false;
  private loading = false;
  private loadTimer: TimerHandle | null = null;
  private loadWaiters: Array<() => void> = [];
  private epoch = 0;
  private disposed = false;
  private overwritten = false;
  private fatal = false;
  // Effective reason of the last write; `fatal` once a fatal save happened.
  private lastReason: PersistReason | null = null;
  // Bumped by a lifecycle write, stopCheckpoints() and dispose(): a trailing
  // checkpoint queued before one of them must not land after it.
  private generation = 0;
  private lastPullAt = -Infinity;
  private flight: Promise<void> | null = null;
  private trailing: Promise<void> | null = null;
  private trailingGeneration = 0;
  private lastPut: Promise<void> | null = null;
  private writes = 0;
  private checkpointTimer: TimerHandle | null = null;
  private checkpointAt = 0;
  private checkpointsOn = false;
  private startedAt = 0;
  private lastWriteAt = -Infinity;
  private written: Written | null = null;
  private failures = 0;
  private backoffUntil = 0;

  constructor(
    adapter: PersistenceAdapter,
    options: SessionPersistenceOptions = {},
  ) {
    this.adapter = adapter;
    this.key = options.key ?? KEY;
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimeout ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimer =
      options.clearTimeout ?? ((handle) => clearTimeout(handle));
    this.getSessionId = options.getSessionId ?? (() => '');
    this.read = options.read ?? (() => null);
    this.onStatusChange = options.onStatusChange ?? (() => {});
  }

  getStatus(): PreviousSessionStatus {
    return this.status;
  }

  /** Read the stored session once. Later calls do nothing. */
  async load(): Promise<void> {
    if (this.loadStarted || this.disposed) {
      return;
    }
    this.loadStarted = true;
    this.loading = true;
    const epoch = this.epoch;
    this.setStatus('loading');
    // A getItem that never settles must not hold back every later save.
    this.loadTimer = this.setTimer(() => this.settleLoad(), LOAD_TIMEOUT_MS);

    let stored: string | null = null;
    let failed = false;
    try {
      stored = await this.adapter.getItem(this.key);
    } catch {
      failed = true;
    }
    this.settleLoad();
    // remove() ran while reading: what was read is gone.
    if (this.disposed || epoch !== this.epoch) {
      return;
    }
    if (failed) {
      this.setStatus('unreadable');
    } else if (!stored) {
      this.setStatus('none');
    } else {
      this.raw = stored;
      this.parseTimer = this.setTimer(() => this.parseStored(), 0);
    }
  }

  /** The previous session, parsing it now if that has not happened yet. */
  getPrevious(): ParsedSession | null {
    this.parseStored();
    return this.previous;
  }

  private parseStored(): void {
    if (this.parseTimer !== null) {
      this.clearTimer(this.parseTimer);
      this.parseTimer = null;
    }
    const stored = this.raw;
    if (stored === null) {
      return;
    }
    this.raw = null;
    const parsed = parseSession(stored);
    if (!parsed) {
      this.setStatus('unreadable');
    } else if (this.now() - parsed.savedAt > SESSION_TTL_MS) {
      // A save made since then replaced the value; removing it would delete
      // the newer one.
      if (!this.overwritten) {
        void this.removeKey();
      }
      this.setStatus('none');
    } else if (parsed.session === this.getSessionId()) {
      this.setStatus('none');
    } else {
      this.previous = parsed;
      this.setStatus('ready');
    }
  }

  private settleLoad(): void {
    if (this.loadTimer !== null) {
      this.clearTimer(this.loadTimer);
      this.loadTimer = null;
    }
    this.loading = false;
    const waiters = this.loadWaiters;
    this.loadWaiters = [];
    for (const waiter of waiters) {
      waiter();
    }
  }

  private setStatus(next: PreviousSessionStatus): void {
    if (this.status !== next) {
      this.status = next;
      this.onStatusChange();
    }
  }

  /**
   * Save the current session. Everything up to the adapter's `setItem` runs
   * synchronously unless the initial read is still pending (a `fatal` save
   * never waits). Checkpoints are single-flight with one trailing write.
   */
  save(reason: PersistReason): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (reason === 'fatal') {
      this.fatal = true;
    } else if (this.loading) {
      return new Promise<void>((resolve) => {
        this.loadWaiters.push(resolve);
      }).then(() => this.save(reason));
    }
    if (this.tooSoon(reason)) {
      return this.retryIfUnstored(reason);
    }
    return reason === 'checkpoint' ? this.checkpoint() : this.write(reason);
  }

  /** Begin saving every 30 s (first after 2 s). Does nothing once running. */
  startCheckpoints(): void {
    if (this.checkpointsOn || this.disposed) {
      return;
    }
    this.checkpointsOn = true;
    this.startedAt = this.now();
    this.lastPullAt = -Infinity;
    this.scheduleCheckpoint(CHECKPOINT_FIRST_MS);
  }

  stopCheckpoints(): void {
    this.checkpointsOn = false;
    this.generation++;
    if (this.checkpointTimer !== null) {
      this.clearTimer(this.checkpointTimer);
      this.checkpointTimer = null;
    }
  }

  /**
   * A problem was recorded: bring the next checkpoint forward, but at most once
   * per checkpoint window, so a stream of errors cannot turn the 30 s cadence
   * into a write every 2 s.
   */
  noteProblem(): void {
    if (!this.checkpointsOn || this.now() - this.lastPullAt < CHECKPOINT_MS) {
      return;
    }
    const base = Math.max(this.lastWriteAt, this.startedAt);
    const delay = Math.max(0, base + CHECKPOINT_FIRST_MS - this.now());
    if (this.now() + delay < this.checkpointAt) {
      this.lastPullAt = this.now();
      this.scheduleCheckpoint(delay);
    }
  }

  private scheduleCheckpoint(delay: number): void {
    if (this.checkpointTimer !== null) {
      this.clearTimer(this.checkpointTimer);
    }
    this.checkpointAt = this.now() + delay;
    this.checkpointTimer = this.setTimer(() => {
      this.checkpointTimer = null;
      if (!this.checkpointsOn) {
        return;
      }
      this.scheduleCheckpoint(CHECKPOINT_MS);
      this.tick();
    }, delay);
  }

  private tick(): void {
    const now = this.now();
    if (now < this.backoffUntil) {
      return;
    }
    let input: SessionInput | null;
    try {
      input = this.read();
    } catch {
      return;
    }
    if (!input || isEmptySession(input)) {
      return;
    }
    const current = coverage(input);
    const changed = !this.written || !sameContent(this.written, current);
    const minorChange =
      this.written?.performance !== current.performance ||
      this.written?.sockets !== current.sockets;
    if (changed || (minorChange && now - this.lastWriteAt >= MINOR_WRITE_MS)) {
      void this.save('checkpoint');
    }
  }

  /**
   * A lifecycle save skipped because a recent write covers it must not be lost
   * with that write: if it fails, store once more.
   */
  private retryIfUnstored(reason: PersistReason): Promise<void> {
    const pending = this.lastPut;
    if (!pending) {
      return Promise.resolve();
    }
    const epoch = this.epoch;
    return pending.then(() =>
      !this.disposed && epoch === this.epoch && this.written === null
        ? this.write(reason)
        : undefined,
    );
  }

  private tooSoon(reason: PersistReason): boolean {
    if (reason !== 'background' && reason !== 'stop') {
      return false;
    }
    // A checkpoint or manual save left a reason that a Home press must replace.
    if (
      this.lastReason !== 'background' &&
      this.lastReason !== 'stop' &&
      this.lastReason !== 'fatal'
    ) {
      return false;
    }
    if (this.now() - this.lastWriteAt >= LIFECYCLE_MIN_GAP_MS) {
      return false;
    }
    try {
      const input = this.read();
      return (
        !!input && !!this.written && sameContent(this.written, coverage(input))
      );
    } catch {
      return false;
    }
  }

  private checkpoint(): Promise<void> {
    if (!this.flight) {
      const flight: Promise<void> = this.write('checkpoint').finally(() => {
        if (this.flight === flight) {
          this.flight = null;
        }
      });
      this.flight = flight;
      return flight;
    }
    const generation = this.generation;
    if (this.trailing && this.trailingGeneration === generation) {
      return this.trailing;
    }
    // A trailing write queued before a generation bump will bail, so it must
    // not stand in for a request made after the bump.
    const trailing: Promise<void> = this.flight.then(() => {
      if (this.trailing === trailing) {
        this.trailing = null;
      }
      return generation === this.generation ? this.checkpoint() : undefined;
    });
    this.trailing = trailing;
    this.trailingGeneration = generation;
    return trailing;
  }

  private write(reason: PersistReason): Promise<void> {
    let value: string;
    let covered: Written;
    let effective: PersistReason;
    try {
      const input = this.read();
      if (!input || isEmptySession(input)) {
        return Promise.resolve();
      }
      covered = coverage(input);
      effective = this.fatal ? 'fatal' : reason;
      value = serializeSession(input, {
        savedAt: this.now(),
        reason: effective,
      });
    } catch {
      return Promise.resolve();
    }
    markQuiet(QUIET_MS, this.now());
    this.overwritten = true;
    this.writes++;
    if (reason !== 'checkpoint') {
      this.generation++;
    }
    this.lastWriteAt = this.now();
    this.lastReason = effective;
    this.written = covered;
    const put = this.put(value).then((ok) => {
      markQuiet(QUIET_MS, this.now());
      if (ok) {
        this.failures = 0;
        return;
      }
      // What was not stored still counts as unsaved.
      if (this.written === covered) {
        this.written = null;
      }
      if (++this.failures >= FAILURES_BEFORE_BACKOFF) {
        this.failures = 0;
        this.backoffUntil = this.now() + BACKOFF_MS;
      }
    });
    this.lastPut = put;
    return put;
  }

  /** Resolves once the write settled or was given up on; never rejects. */
  private put(value: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let timer: TimerHandle | null = this.setTimer(
        () => resolve(false),
        WRITE_TIMEOUT_MS,
      );
      const done = (ok: boolean): void => {
        if (timer !== null) {
          this.clearTimer(timer);
          timer = null;
        }
        resolve(ok);
      };
      try {
        Promise.resolve(this.adapter.setItem(this.key, value)).then(
          () => done(true),
          () => done(false),
        );
      } catch {
        done(false);
      }
    });
  }

  /** Delete the stored session and forget the previous one. */
  async remove(): Promise<void> {
    this.epoch++;
    this.raw = null;
    this.previous = null;
    this.written = null;
    this.lastReason = null;
    this.fatal = false;
    this.lastWriteAt = -Infinity;
    if (this.parseTimer !== null) {
      this.clearTimer(this.parseTimer);
      this.parseTimer = null;
    }
    if (this.loadStarted) {
      this.setStatus('none');
    }
    const writes = this.writes;
    // A write still in flight must not land after the delete.
    if (this.lastPut) {
      await this.lastPut;
    }
    // A save made after clear() is newer than what is being deleted.
    if (writes === this.writes) {
      await this.removeKey();
    }
  }

  private async removeKey(): Promise<void> {
    try {
      await this.adapter.removeItem(this.key);
    } catch {
      /* best-effort */
    }
  }

  /** Stop all timers and ignore anything still pending. */
  dispose(): void {
    this.disposed = true;
    this.generation++;
    this.stopCheckpoints();
    if (this.parseTimer !== null) {
      this.clearTimer(this.parseTimer);
      this.parseTimer = null;
    }
    this.raw = null;
    this.settleLoad();
  }
}
