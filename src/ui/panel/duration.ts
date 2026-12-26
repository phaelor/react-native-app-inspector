import { formatSpan } from '../replay/format';

/** `280 ms`, `1.38 s`, `3 min 05 s`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${ms} ms`;
  }
  return ms < 60_000 ? `${(ms / 1000).toFixed(2)} s` : formatSpan(ms);
}
