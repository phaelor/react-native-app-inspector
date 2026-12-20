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
// How long after a save the inspector must not report problems it caused.
const QUIET_MS = 3000;

type TimerHandle = ReturnType<typeof setTimeout>;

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
  private flight: Promise<void> | null = null;
  private trailing: Promise<void> | null = null;
  private lastPut: Promise<void> | null = null;
  private writes = 0;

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
    return reason === 'checkpoint' ? this.checkpoint() : this.write(reason);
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
    this.trailing ??= this.flight.then(() => {
      this.trailing = null;
      return this.checkpoint();
    });
    return this.trailing;
  }

  private write(reason: PersistReason): Promise<void> {
    let value: string;
    try {
      const input = this.read();
      if (!input || isEmptySession(input)) {
        return Promise.resolve();
      }
      value = serializeSession(input, {
        savedAt: this.now(),
        reason: this.fatal ? 'fatal' : reason,
      });
    } catch {
      return Promise.resolve();
    }
    markQuiet(QUIET_MS, this.now());
    this.overwritten = true;
    this.writes++;
    const put = this.put(value).then(() => markQuiet(QUIET_MS, this.now()));
    this.lastPut = put;
    return put;
  }

  /** Resolves once the write settled or was given up on; never rejects. */
  private put(value: string): Promise<void> {
    return new Promise<void>((resolve) => {
      let timer: TimerHandle | null = this.setTimer(resolve, WRITE_TIMEOUT_MS);
      const done = (): void => {
        if (timer !== null) {
          this.clearTimer(timer);
          timer = null;
        }
        resolve();
      };
      try {
        Promise.resolve(this.adapter.setItem(this.key, value)).then(done, done);
      } catch {
        done();
      }
    });
  }

  /** Delete the stored session and forget the previous one. */
  async remove(): Promise<void> {
    this.epoch++;
    this.raw = null;
    this.previous = null;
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
    if (this.parseTimer !== null) {
      this.clearTimer(this.parseTimer);
      this.parseTimer = null;
    }
    this.raw = null;
    this.settleLoad();
  }
}
