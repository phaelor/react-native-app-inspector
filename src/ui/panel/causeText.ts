import { causeName } from '../../core/correlate';
import type { TimelineEvent } from '../../core/types';
import { formatDuration } from './duration';

const SHOWN_CAUSES = 3;

/** By type: a severe FPS drop or render is also `error` severity. */
const isFailure = (event: TimelineEvent): boolean =>
  event.type === 'error' ||
  (event.type === 'network' && event.severity === 'error');

/** The main causes, one per line: failures first, then the slowest. Null if none. */
export function causeText(
  causes: readonly TimelineEvent[],
  event: TimelineEvent,
): string | null {
  // A request that succeeded does not explain an error.
  const blamed = isFailure(event)
    ? causes.filter((c) => c.type !== 'network' || c.severity !== 'info')
    : causes;
  const lines = [...blamed]
    .sort(
      (a, b) =>
        Number(isFailure(b)) - Number(isFailure(a)) ||
        (b.durationMs ?? 0) - (a.durationMs ?? 0),
    )
    .slice(0, SHOWN_CAUSES)
    .map((cause) =>
      cause.durationMs === undefined
        ? causeName(cause)
        : `${causeName(cause)} (${formatDuration(Math.round(cause.durationMs))})`,
    );
  if (lines.length === 0) {
    return null;
  }
  if (blamed.length === 1) {
    return `Possible cause: ${lines[0]}`;
  }
  const more = blamed.length - lines.length;
  return [
    'Possible causes:',
    ...lines,
    ...(more > 0 ? [`and ${more} more`] : []),
  ].join('\n');
}
