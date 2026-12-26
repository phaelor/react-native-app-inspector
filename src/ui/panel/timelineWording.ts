import type { TimelineEvent } from '../../core/types';
import { formatDuration } from './duration';

const EVENT_TYPE_NAMES: Record<TimelineEvent['type'], string> = {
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

/** A captured `console.warn` is an `error` event of `warn` severity. */
export function eventTypeName({ type, severity }: TimelineEvent): string {
  return type === 'error' && severity === 'warn'
    ? 'Warning'
    : EVENT_TYPE_NAMES[type];
}

/** The line under a row's title. The label is not repeated here. */
export function eventMeta(event: TimelineEvent): string {
  const parts = [eventTypeName(event)];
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
