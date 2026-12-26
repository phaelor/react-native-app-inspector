import type { InspectorProblem, TimelineEvent } from '../../core/types';
import { isQuiet, markQuiet } from '../../core/quiet';
import { describeCauses } from '../../core/correlate';

/** Wait before delivering, so the render, tap and freeze of one incident batch. */
export const PROBLEM_DELAY_MS = 250;
/** An FPS drop this close to a more specific problem is not reported. */
export const PROBLEM_NEAR_MS = 2000;
/** One delivery per kind and screen in this time, unless severity rises. */
export const PROBLEM_COOLDOWN_MS = 30000;
/** No render or frame problems this long after the inspector's own work. */
export const PROBLEM_QUIET_MS = 2000;

type Severity = InspectorProblem['severity'];
type Kind = InspectorProblem['kind'];
type Fields = InspectorProblem extends infer P
  ? P extends InspectorProblem
    ? Omit<
        P,
        'severity' | 'message' | 'screen' | 'timestamp' | 'eventId' | 'cause'
      >
    : never
  : never;

export interface ProblemDraft {
  kind: Kind;
  severity: Severity;
  screen?: string;
  timestamp: number;
  event: TimelineEvent;
  message: string;
  fields: Fields;
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const rank = (severity: Severity): number => (severity === 'error' ? 1 : 0);

/** Kinds that the inspector's own rendering and saving can cause. */
const isSelfInflictable = (kind: Kind): boolean =>
  kind === 'fps-drop' || kind === 'frozen-frame' || kind === 'slow-render';

/**
 * Map a Timeline event to a problem, or `null`. Only the event's `type`,
 * `severity`, `durationMs`, `label` and `data` are read, so the Timeline's own
 * thresholds decide what counts. Anything else is ignored: later event types
 * stay out until a kind is added for them.
 */
export function toProblemDraft(event: TimelineEvent): ProblemDraft | null {
  const { severity, data } = event;
  if (severity !== 'warn' && severity !== 'error') {
    return null;
  }
  const base = { severity, screen: event.screen, timestamp: event.timestamp };
  const make = (kind: Kind, message: string, fields: Fields): ProblemDraft => ({
    ...base,
    kind,
    event,
    message,
    fields,
  });

  switch (event.type) {
    case 'fps': {
      if (data?.frozen === true) {
        const durationMs = isNumber(event.durationMs)
          ? event.durationMs
          : data.stallMs;
        return isNumber(durationMs)
          ? make('frozen-frame', `Frozen frame (${durationMs} ms)`, {
              kind: 'frozen-frame',
              durationMs,
            })
          : null;
      }
      const from = data?.from;
      const to = data?.to;
      return isNumber(from) && isNumber(to)
        ? make('fps-drop', `FPS dropped from ${from} to ${to}`, {
            kind: 'fps-drop',
            fromFps: from,
            toFps: to,
          })
        : null;
    }
    case 'memory': {
      const before = data?.beforeMb;
      const after = data?.afterMb;
      return isNumber(before) && isNumber(after) && after > before
        ? make(
            'memory-jump',
            `Memory grew from ${Math.round(before)} to ${Math.round(after)} MB`,
            { kind: 'memory-jump', beforeMb: before, afterMb: after },
          )
        : null;
    }
    case 'render':
      return isNumber(event.durationMs)
        ? make(
            'slow-render',
            `Slow render of ${event.label} (${event.durationMs} ms)`,
            {
              kind: 'slow-render',
              profilerId: event.label,
              durationMs: event.durationMs,
            },
          )
        : null;
    case 'interaction':
      return isNumber(event.durationMs)
        ? make(
            'slow-interaction',
            `Slow interaction (${event.durationMs} ms)`,
            { kind: 'slow-interaction', latencyMs: event.durationMs },
          )
        : null;
    default:
      return null;
  }
}

/**
 * The `cause` text: render, navigation and memory events only. A network
 * label is `METHOD /path`, and paths can carry ids, so it is left out.
 */
export function describeProblemCauses(
  causes: readonly TimelineEvent[],
): string | undefined {
  const shown = causes.filter(
    (cause) =>
      cause.type === 'render' ||
      cause.type === 'navigation' ||
      cause.type === 'memory',
  );
  return shown.length ? describeCauses(shown) : undefined;
}

export interface ProblemReporterOptions {
  /** Wall clock (epoch ms), the Timeline's. Defaults to a live `Date.now`. */
  now?: () => number;
  /** Run `callback` after `ms`; returns a function that cancels it. */
  schedule?: (callback: () => void, ms: number) => () => void;
  /** Text for the `cause` field, taken when the problem is delivered. */
  describeCause?: (event: TimelineEvent) => string | undefined;
  /** Called once per cycle (see {@link ProblemReporter.reset}) when the handler throws. */
  onHandlerError?: (kind: Kind) => void;
}

const defaultSchedule = (callback: () => void, ms: number): (() => void) => {
  const handle = setTimeout(callback, ms);
  return () => clearTimeout(handle);
};

/**
 * Turns Timeline events into rate-limited calls to the host's `onProblem`.
 * `observe` runs inside a commit or frame callback, so it only queues; the
 * handler is called from a timer, never from the write that detected the
 * problem.
 */
export class ProblemReporter {
  private readonly now: () => number;
  private readonly schedule: (callback: () => void, ms: number) => () => void;
  private readonly describeCause: (event: TimelineEvent) => string | undefined;
  private readonly onHandlerError: (kind: Kind) => void;
  private handler: ((problem: InspectorProblem) => void) | null = null;
  private readonly drafts = new Map<string, ProblemDraft>();
  private readonly delivered = new Map<
    string,
    { at: number; severity: Severity }
  >();
  private cancelTimer: (() => void) | null = null;
  private lastOtherAt: number | null = null;
  private handlerErrorReported = false;
  private generation = 0;

  constructor(options: ProblemReporterOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.schedule = options.schedule ?? defaultSchedule;
    this.describeCause = options.describeCause ?? (() => undefined);
    this.onHandlerError = options.onHandlerError ?? (() => {});
  }

  /** Replace the handler. `null` drops what is waiting to be delivered. */
  setHandler(handler: ((problem: InspectorProblem) => void) | null): void {
    this.handler = handler;
    if (!handler) {
      this.dropPending();
    }
  }

  /** Never throws: the caller may be React's `Profiler.onRender`. */
  observe(event: TimelineEvent): void {
    try {
      if (!this.handler) {
        return;
      }
      const draft = toProblemDraft(event);
      if (!draft) {
        return;
      }
      const now = this.now();
      if (draft.kind !== 'fps-drop') {
        this.lastOtherAt = Math.max(
          this.lastOtherAt ?? draft.timestamp,
          draft.timestamp,
        );
      }
      if (isSelfInflictable(draft.kind) && isQuiet(now)) {
        return;
      }
      const key = keyOf(draft);
      const queued = this.drafts.get(key);
      if (!queued || rank(draft.severity) > rank(queued.severity)) {
        this.drafts.set(key, draft);
      }
      this.cancelTimer ??= this.schedule(() => this.flush(), PROBLEM_DELAY_MS);
    } catch {
      /* the inspector must not break the host */
    }
  }

  /** Forget everything pending and the cooldowns; called on stop and clear. */
  reset(): void {
    this.generation++;
    this.dropPending();
    this.delivered.clear();
    this.lastOtherAt = null;
    this.handlerErrorReported = false;
  }

  private dropPending(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.drafts.clear();
  }

  private flush(): void {
    this.cancelTimer = null;
    const batch = [...this.drafts.values()].sort(
      (a, b) => a.timestamp - b.timestamp,
    );
    this.drafts.clear();
    const generation = this.generation;

    for (const draft of batch) {
      const handler = this.handler;
      if (!handler || generation !== this.generation) {
        return;
      }
      const now = this.now();
      if (
        draft.kind === 'fps-drop' &&
        this.lastOtherAt !== null &&
        Math.abs(draft.timestamp - this.lastOtherAt) <= PROBLEM_NEAR_MS
      ) {
        continue;
      }
      const key = keyOf(draft);
      const last = this.delivered.get(key);
      if (
        last &&
        now - last.at >= 0 &&
        now - last.at < PROBLEM_COOLDOWN_MS &&
        rank(draft.severity) <= rank(last.severity)
      ) {
        continue;
      }
      this.delivered.set(key, { at: now, severity: draft.severity });
      this.deliver(handler, draft);
    }
  }

  private deliver(
    handler: (problem: InspectorProblem) => void,
    draft: ProblemDraft,
  ): void {
    markQuiet(PROBLEM_QUIET_MS, this.now());
    let cause: string | undefined;
    try {
      cause = this.describeCause(draft.event);
    } catch {
      cause = undefined;
    }
    const problem: InspectorProblem = {
      ...draft.fields,
      severity: draft.severity,
      message: draft.message,
      screen: draft.screen,
      timestamp: draft.timestamp,
      eventId: draft.event.id,
      ...(cause ? { cause } : {}),
    };
    try {
      handler(problem);
    } catch {
      this.reportHandlerError(draft.kind);
    }
    markQuiet(PROBLEM_QUIET_MS, this.now());
  }

  private reportHandlerError(kind: Kind): void {
    if (this.handlerErrorReported) {
      return;
    }
    this.handlerErrorReported = true;
    try {
      this.onHandlerError(kind);
    } catch {
      /* best-effort */
    }
  }
}

function keyOf(draft: ProblemDraft): string {
  return `${draft.kind}|${draft.screen ?? ''}`;
}
