import type { TimelineCorrelation, TimelineEvent } from './types';

/** How far before a problem the correlation looks for causes. */
export const DEFAULT_CORRELATION_WINDOW_MS = 2000;

function durationSuffix({ durationMs }: TimelineEvent): string {
  return durationMs === undefined ? '' : ` (${durationMs}ms)`;
}

/** The "Possible cause: …" text for correlated events, shared with `onProblem`. */
export function describeCauses(causes: readonly TimelineEvent[]): string {
  const parts = causes.map((cause) => {
    switch (cause.type) {
      case 'render':
        return `${cause.label} render${durationSuffix(cause)}`;
      case 'network':
        return `${cause.label}${durationSuffix(cause)}`;
      case 'navigation':
        return `navigation → ${cause.label}`;
      default:
        return cause.label;
    }
  });
  return `Possible cause: ${parts.join(' + ')}`;
}

/**
 * The notable events in the `windowMs` just before `target`, as likely causes.
 * A pure function of the given list, so a loaded session can be explained the
 * same way as the live one.
 */
export function correlateEvents(
  events: readonly TimelineEvent[],
  target: TimelineEvent,
  windowMs: number,
): TimelineCorrelation {
  const from = target.timestamp - windowMs;
  // An inner commit and the enclosing one can land in the same millisecond;
  // within a tie, only what was recorded earlier can be a cause.
  // A target that is not in the list has no position, so nothing is excluded.
  const found = events.findIndex((event) => event.id === target.id);
  const position = found === -1 ? events.length : found;
  const causes = events
    .filter(
      (candidate, index) =>
        candidate.id !== target.id &&
        (candidate.timestamp < target.timestamp ||
          (candidate.timestamp === target.timestamp && index < position)) &&
        candidate.timestamp >= from &&
        (candidate.type === 'render' ||
          candidate.type === 'network' ||
          candidate.type === 'navigation' ||
          candidate.type === 'memory') &&
        (candidate.severity !== 'info' || candidate.durationMs !== undefined),
    )
    .sort((a, b) => a.timestamp - b.timestamp);

  return {
    event: target,
    causes: causes.map((cause) => ({ ...cause })),
    summary: causes.length ? describeCauses(causes) : null,
  };
}

/** The most recent FPS event or non-info event, which correlation explains. */
export function latestProblem(
  events: readonly TimelineEvent[],
): TimelineEvent | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event && (event.type === 'fps' || event.severity !== 'info')) {
      return event;
    }
  }
  return undefined;
}
