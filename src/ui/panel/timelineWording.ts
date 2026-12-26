import type { TimelineEvent } from '../../core/types';
import { formatDuration } from './duration';

export const EVENT_TYPE_NAMES: Record<TimelineEvent['type'], string> = {
  lifecycle: 'Lifecycle',
  action: 'Action',
  navigation: 'Navigation',
  render: 'Render',
  network: 'Network',
  fps: 'Performance',
  memory: 'Memory',
  error: 'Error',
  interaction: 'Tap',
};

/** The line under a row's title. The label is not repeated here. */
export function eventMeta(event: TimelineEvent): string {
  const parts = [EVENT_TYPE_NAMES[event.type]];
  if (event.screen) {
    parts.push(event.screen);
  }
  const status = event.type === 'network' ? event.data?.status : undefined;
  if (typeof status === 'number') {
    parts.push(String(status));
  }
  if (event.durationMs !== undefined) {
    const took = formatDuration(Math.round(event.durationMs));
    parts.push(
      event.type === 'interaction'
        ? `responded in ${took}`
        : event.type === 'navigation'
          ? `loaded in ${took}`
          : took,
    );
  }
  return parts.join(' · ');
}
