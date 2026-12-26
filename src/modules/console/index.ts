import type { ConsoleLevel, ConsoleLogEntry } from '../../core/types';
import {
  createCoalescingPublisher,
  type CoalescingPublisher,
  type PublisherTimers,
} from '../../core/publisher';
import { uid } from '../../core/uid';
import { formatConsoleArgs, isDimmedTemplate } from './format';
import { installConsoleSink, type ConsoleMethodName } from './hook';

export { withoutConsoleCapture } from './hook';

const LEVELS: readonly ConsoleLevel[] = [
  'log',
  'info',
  'debug',
  'warn',
  'error',
];
/** log / info / debug above this many per window are dropped; warn and error never are. */
const MAX_PER_WINDOW = 500;
const WINDOW_MS = 1000;
const PUBLISH_INTERVAL_MS = 250;

export interface ConsoleLoggerOptions {
  /** One call per publish, oldest first. */
  onEntries: (entries: ConsoleLogEntry[]) => void;
  getScreen?: () => string | undefined;
  /** Most lines held between two publishes. */
  getCapacity?: () => number;
  now?: () => number;
  timers?: PublisherTimers;
}

function isNoisy(level: ConsoleMethodName): boolean {
  return level === 'log' || level === 'info' || level === 'debug';
}

/**
 * Records every `console.log/info/debug/warn/error` call as a formatted,
 * redacted, capped entry. Entries are handed over in batches (every 250 ms,
 * and at once on `flush`) so a chatty app costs one store update per tick.
 */
export class ConsoleLogger {
  private readonly options: ConsoleLoggerOptions;
  private readonly now: () => number;
  private publisher: CoalescingPublisher | null = null;
  private uninstall: (() => void) | null = null;
  private pending: ConsoleLogEntry[] = [];
  private seq = 0;
  private windowStart = 0;
  private windowCount = 0;
  private skipped = 0;

  constructor(options: ConsoleLoggerOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  start(): void {
    if (this.uninstall) {
      return;
    }
    this.publisher = createCoalescingPublisher(
      (forced) => this.publish(forced),
      PUBLISH_INTERVAL_MS,
      this.options.timers,
    );
    this.uninstall = installConsoleSink(LEVELS, (method, args) =>
      this.capture(method, args),
    );
  }

  /** Publishes what is pending, then stops capturing. */
  stop(): void {
    if (!this.uninstall) {
      return;
    }
    const uninstall = this.uninstall;
    this.uninstall = null;
    try {
      this.publisher?.flush();
    } finally {
      this.publisher?.dispose();
      this.publisher = null;
      uninstall();
    }
  }

  /** Hands pending entries over now: app going to background, fatal error. */
  flush(): void {
    this.publisher?.flush();
  }

  /** Drops what was captured but not yet published. */
  clear(): void {
    this.pending = [];
    this.skipped = 0;
    this.windowCount = 0;
    this.windowStart = 0;
  }

  private capture(method: ConsoleMethodName, args: unknown[]): void {
    if (isDimmedTemplate(args)) {
      return;
    }
    const timestamp = this.now();
    if (isNoisy(method) && !this.admit(timestamp)) {
      return;
    }
    const screen = this.options.getScreen?.();
    this.append({
      id: uid('log'),
      seq: ++this.seq,
      timestamp,
      level: method,
      message: formatConsoleArgs(args),
      ...(screen ? { screen } : {}),
    });
  }

  private admit(now: number): boolean {
    if (now - this.windowStart >= WINDOW_MS || now < this.windowStart) {
      this.closeWindow(now);
    }
    if (this.windowCount >= MAX_PER_WINDOW) {
      this.skipped++;
      this.publisher?.schedule();
      return false;
    }
    this.windowCount++;
    return true;
  }

  /** Starts a new window, leaving one row for what the old one dropped. */
  private closeWindow(now: number): void {
    if (this.skipped > 0) {
      this.pending.push({
        id: uid('log'),
        seq: ++this.seq,
        timestamp: now,
        level: 'info',
        message: `${this.skipped} ${this.skipped === 1 ? 'line' : 'lines'} skipped (too fast)`,
        skipped: this.skipped,
      });
    }
    this.windowStart = now;
    this.windowCount = 0;
    this.skipped = 0;
  }

  private append(entry: ConsoleLogEntry): void {
    this.pending.push(entry);
    const capacity = this.options.getCapacity?.() ?? 500;
    if (this.pending.length > capacity * 2) {
      this.pending = this.pending.slice(-capacity);
    }
    this.publisher?.schedule();
  }

  private publish(forced: boolean): void {
    if (this.skipped > 0) {
      const now = this.now();
      if (
        forced ||
        now - this.windowStart >= WINDOW_MS ||
        now < this.windowStart
      ) {
        this.closeWindow(now);
      } else {
        this.publisher?.schedule();
      }
    }
    if (this.pending.length === 0) {
      return;
    }
    const batch = this.pending;
    this.pending = [];
    try {
      this.options.onEntries(batch);
    } catch {
      // A failing store listener must not break the app, stop() or a save.
    }
  }
}
