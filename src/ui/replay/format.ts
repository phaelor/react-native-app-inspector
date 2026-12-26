import type { SessionDescriptor } from '../../core/stateAt';
import type { PerformanceSample } from '../../core/types';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

// Within this of a landmark the readout says "At …" instead of "0.0 s before".
const AT_MS = 50;

const pad = (n: number): string => String(n).padStart(2, '0');

/** `12.4 s`, `3 min 05 s`, `1 h 04 min`. */
export function formatSpan(ms: number): string {
  const tenths = Math.round(Math.max(0, ms) / 100);
  if (tenths < 600) {
    return `${(tenths / 10).toFixed(1)} s`;
  }
  const total = Math.round(Math.max(0, ms) / 1000);
  if (total < 3600) {
    return `${Math.floor(total / 60)} min ${pad(total % 60)} s`;
  }
  return `${Math.floor(total / 3600)} h ${pad(Math.floor((total % 3600) / 60))} min`;
}

const unit = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? '' : 's'}`;

/** The same span in full words, for a screen reader. */
export function spokenSpan(ms: number): string {
  const tenths = Math.round(Math.max(0, ms) / 100);
  if (tenths < 600) {
    return `${(tenths / 10).toFixed(1)} seconds`;
  }
  const total = Math.round(Math.max(0, ms) / 1000);
  if (total < 3600) {
    return `${unit(Math.floor(total / 60), 'minute')} ${unit(total % 60, 'second')}`;
  }
  return `${unit(Math.floor(total / 3600), 'hour')} ${unit(Math.floor((total % 3600) / 60), 'minute')}`;
}

/** `14:03` in the device's local time. */
export function formatTime(t: number): string {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `14:03:27.4` in the device's local time. */
export function formatClock(t: number): string {
  const d = new Date(t);
  return `${formatTime(t)}:${pad(d.getSeconds())}.${Math.floor(d.getMilliseconds() / 100)}`;
}

/** `12 Dec` (with the year when it is not this one), or `null` today. */
export function formatDate(t: number, now: number = Date.now()): string | null {
  const d = new Date(t);
  const today = new Date(now);
  if (
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate()
  ) {
    return null;
  }
  const day = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === today.getFullYear()
    ? day
    : `${day} ${d.getFullYear()}`;
}

/** The first readout line: where T sits relative to the landmark of the view. */
export function primaryReadout(
  descriptor: Pick<SessionDescriptor, 'origin' | 'crash'>,
  t: number,
  end: number,
  span: (ms: number) => string = formatSpan,
): string {
  if (descriptor.origin === 'live') {
    const d = end - t;
    return d < AT_MS ? 'At pause' : `${span(d)} before pause`;
  }
  if (descriptor.crash) {
    const d = t - descriptor.crash.at;
    if (Math.abs(d) < AT_MS) {
      return 'At the crash';
    }
    return d < 0
      ? `${span(-d)} before the crash`
      : `${span(d)} after the crash`;
  }
  const d = end - t;
  return d < AT_MS ? 'At the last save' : `${span(d)} before the last save`;
}

/** The second line: wall-clock time, with the date when it is not today. */
export function secondaryReadout(
  t: number,
  screen: string | null,
  now: number = Date.now(),
): string {
  const date = formatDate(t, now);
  const clock = `${date ? `${date} ` : ''}${formatClock(t)}`;
  return screen ? `${clock} · on ${screen}` : clock;
}

/** The third line: `57 fps · 12% CPU · 281 MB`, with only what was measured. */
export function sampleReadout(sample: PerformanceSample | null): string | null {
  if (!sample) {
    return null;
  }
  const fps = sample.uiFps > 0 ? sample.uiFps : sample.jsFps;
  const parts = [
    fps > 0 ? `${fps} fps` : null,
    sample.cpuPercent !== undefined ? `${sample.cpuPercent}% CPU` : null,
    sample.usedMemoryMb !== undefined
      ? `${Math.round(sample.usedMemoryMb)} MB`
      : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** What a screen reader says for the slider's value. */
export function spokenReadout(
  descriptor: Pick<SessionDescriptor, 'origin' | 'crash'>,
  t: number,
  end: number,
  screen: string | null,
  eventLabel: string | null,
): string {
  const d = new Date(t);
  const parts = [
    primaryReadout(descriptor, t, end, spokenSpan),
    `${formatTime(t)}:${pad(d.getSeconds())}`,
  ];
  if (screen) {
    parts.push(`on ${screen}`);
  }
  if (eventLabel) {
    parts.push(eventLabel);
  }
  return parts.join(', ');
}
