import type { ConsoleLevel, ConsoleLogEntry } from '../../core/types';

export type LogLevelFilter = 'all' | ConsoleLevel;

export const LEVEL_LABEL: Record<ConsoleLevel, string> = {
  log: 'LOG',
  info: 'INFO',
  debug: 'DEBUG',
  warn: 'WARN',
  error: 'ERROR',
};

export const LEVEL_FILTERS: ReadonlyArray<{
  key: LogLevelFilter;
  label: string;
}> = [
  { key: 'all', label: 'All' },
  { key: 'log', label: 'Log' },
  { key: 'info', label: 'Info' },
  { key: 'debug', label: 'Debug' },
  { key: 'warn', label: 'Warn' },
  { key: 'error', label: 'Error' },
];

/** Keeps Copy all bounded: the newest lines win. */
export const MAX_COPY_CHARS = 256_000;

export const EMPTY_LOGS: readonly ConsoleLogEntry[] = Object.freeze([]);

/** Newest first, narrowed by level and by a case-insensitive text match. */
export function filterLogs(
  logs: readonly ConsoleLogEntry[],
  level: LogLevelFilter,
  search: string,
): ConsoleLogEntry[] {
  const query = search.trim().toLowerCase();
  const rows: ConsoleLogEntry[] = [];
  for (let i = logs.length - 1; i >= 0; i--) {
    const entry = logs[i];
    if (!entry || (level !== 'all' && entry.level !== level)) {
      continue;
    }
    if (query === '' || entry.message.toLowerCase().includes(query)) {
      rows.push(entry);
    }
  }
  return rows;
}

/** A saved session keeps the text of these levels only. */
export function isTextSaved(entry: ConsoleLogEntry): boolean {
  return entry.level === 'warn' || entry.level === 'error';
}

/** Warn and error lines: what the tab badge counts. */
export function countProblems(logs: readonly ConsoleLogEntry[]): number {
  let count = 0;
  for (const entry of logs) {
    if (isTextSaved(entry)) {
      count += 1;
    }
  }
  return count;
}

const pad = (value: number, width = 2): string =>
  String(value).padStart(width, '0');

export function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${formatClock(timestamp)}.${pad(date.getMilliseconds(), 3)}`;
}

export function logLine(entry: ConsoleLogEntry): string {
  return `${formatDateTime(entry.timestamp)} ${LEVEL_LABEL[entry.level]} ${entry.message}`;
}

/** Oldest first, as a terminal would show it, keeping the newest lines. */
export function formatLogsForCopy(rows: readonly ConsoleLogEntry[]): string {
  const lines: string[] = [];
  let size = 0;
  for (const entry of rows) {
    const line = logLine(entry);
    if (size + line.length + 1 > MAX_COPY_CHARS && lines.length > 0) {
      break;
    }
    lines.push(line);
    size += line.length + 1;
  }
  return lines.reverse().join('\n');
}
