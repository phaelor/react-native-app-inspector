import type { NetworkLogEntry } from '../../core/types';
import type { Tone } from './tone';

/**
 * Entries are recorded on completion, so a missing status means no response.
 * A GraphQL server answers 200 with `errors`, which is a failure too.
 */
export function isFailedRequest(entry: NetworkLogEntry): boolean {
  return (
    entry.status === undefined ||
    entry.status >= 400 ||
    (entry.graphql?.errors ?? 0) > 0
  );
}

export function requestTone(entry: NetworkLogEntry, pending: boolean): Tone {
  if (pending) {
    return 'secondary';
  }
  if (isFailedRequest(entry)) {
    return 'bad';
  }
  return (entry.status ?? 0) >= 300 ? 'warn' : 'good';
}

export function splitUrl(url: string): { host: string; path: string } {
  const match = /^[a-z][a-z\d+.-]*:\/\/([^/?#]*)(.*)$/i.exec(url);
  if (!match) {
    return { host: '', path: url };
  }
  return { host: match[1] ?? '', path: match[2] || '/' };
}

export function bodyText(value: unknown): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

const shellQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

export function headerLines(
  headers: Record<string, string> | undefined,
): string | null {
  if (!headers) {
    return null;
  }
  const lines = Object.entries(headers).map(
    ([name, value]) => `${name}: ${value}`,
  );
  return lines.length > 0 ? lines.join('\n') : null;
}

export function headerValue(
  headers: Record<string, string> | undefined,
  name: string,
): string | undefined {
  const found = Object.entries(headers ?? {}).find(
    ([key]) => key.toLowerCase() === name,
  );
  return found?.[1];
}

/** A `content-length` header as text; `undefined` when it is not a count. */
export function sizeText(length: string | undefined): string | undefined {
  if (length === undefined || !/^\d+$/.test(length.trim())) {
    return undefined;
  }
  const bytes = Number(length);
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function asCurl(entry: NetworkLogEntry): string {
  const parts = [`curl -X ${entry.method} ${shellQuote(entry.url)}`];
  for (const [name, value] of Object.entries(entry.requestHeaders ?? {})) {
    parts.push(`  -H ${shellQuote(`${name}: ${value}`)}`);
  }
  const req = bodyText(entry.requestBody);
  if (req) {
    parts.push(`  -d ${shellQuote(req)}`);
  }
  return parts.join(' \\\n');
}
