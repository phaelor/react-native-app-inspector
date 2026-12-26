import type { SocketFrame, SocketLogEntry } from '../../core/types';

export const STATE_LABEL: Record<SocketLogEntry['state'], string> = {
  open: 'Open',
  closed: 'Closed',
  error: 'Error',
};

export const DIRECTION_LABEL: Record<SocketFrame['direction'], string> = {
  in: '↓ Received',
  out: '↑ Sent',
};

export const EMPTY_SOCKETS: readonly SocketLogEntry[] = Object.freeze([]);

/** Ids, newest connection first, narrowed by a case-insensitive URL match. */
export function filterSocketIds(
  sockets: readonly SocketLogEntry[],
  search: string,
): string[] {
  const query = search.trim().toLowerCase();
  const ids: string[] = [];
  for (let i = sockets.length - 1; i >= 0; i--) {
    const entry = sockets[i];
    if (entry && (query === '' || entry.url.toLowerCase().includes(query))) {
      ids.push(entry.id);
    }
  }
  return ids;
}

/** Only whitespace and control characters: a row would look blank. */
// eslint-disable-next-line no-control-regex
const INVISIBLE = /^[\s\u0000-\u001f\u007f-\u009f]+$/;

export function frameSummary(frame: SocketFrame): string {
  if (frame.auth !== undefined) {
    const name = frame.auth ? ` · ${frame.auth}` : '';
    return `auth frame, ${frame.bytes} bytes${name}`;
  }
  if (frame.kind === 'binary') {
    return `binary ${frame.bytes} bytes`;
  }
  // Missing, not empty: payloads are not captured.
  if (frame.preview === undefined) {
    return `text ${frame.bytes} bytes`;
  }
  if (frame.preview && INVISIBLE.test(frame.preview)) {
    return `text ${frame.bytes} bytes, not printable`;
  }
  return frame.preview || '(empty)';
}
