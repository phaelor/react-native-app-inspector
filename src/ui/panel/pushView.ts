import type { PushAppState, PushEvent, PushLogEntry } from '../../core/types';

export const EMPTY_PUSHES: readonly PushLogEntry[] = Object.freeze([]);

export const EVENT_LABEL: Record<PushEvent, string> = {
  received: 'Received',
  opened: 'Opened',
  dismissed: 'Dismissed',
};

export const APP_STATE_LABEL: Record<PushAppState, string> = {
  foreground: 'Foreground',
  background: 'Background',
  quit: 'Quit',
};

export function formatAge(elapsedMs: number): string {
  const seconds = Math.floor(elapsedMs / 1000);
  if (seconds < 5) {
    return 'now';
  }
  if (seconds < 60) {
    return `${seconds}s ago`;
  }
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)}m ago`;
  }
  if (seconds < 86_400) {
    return `${Math.floor(seconds / 3600)}h ago`;
  }
  return `${Math.floor(seconds / 86_400)}d ago`;
}

/** A row read back from a saved session keeps the size of its text, not the text. */
export function isTextNotSaved(entry: PushLogEntry): boolean {
  return (
    entry.payloadChars > 0 &&
    entry.title === undefined &&
    entry.body === undefined &&
    entry.data === undefined
  );
}

export function rowTitle(entry: PushLogEntry): string {
  return entry.title ?? (isTextNotSaved(entry) ? 'not saved' : '(no title)');
}

export function formatDataKeys(entry: PushLogEntry): string {
  const names = entry.dataKeys.join(', ');
  const unnamed = entry.dataKeyCount - entry.dataKeys.length;
  if (unnamed <= 0) {
    return names;
  }
  return names ? `${names} +${unnamed} more` : `${unnamed} (names not kept)`;
}
