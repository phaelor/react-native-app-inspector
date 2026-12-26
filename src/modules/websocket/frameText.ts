import type { SocketFrame } from '../../core/types';
import {
  REDACTED,
  TRUNCATED_SUFFIX,
  isOpaqueSegment,
  isSecretKey,
  redactBounded,
  redactText,
  redactUrlLike,
  truncate,
} from '../network/redact';

export const MAX_PREVIEW_CHARS = 1024;
/** Longest JSON text worth parsing to redact it key by key. */
export const MAX_PARSED_CHARS = 32 * 1024;
/** Scrubbed ahead of the preview cap, so a secret lying across it is still recognised. */
const SCRUB_WINDOW_CHARS = 8 * 1024;
const WINDOW_DELIMITERS = ' \t\r\n"\',;&';
const MAX_REASON_CHARS = 500;
const MAX_REASON_INPUT_CHARS = 4 * MAX_REASON_CHARS;

const AUTH_NAMES =
  'connection_init|auth|authenticate|authentication|authorize|login';
// Searched in the whole frame: a large one is not parsed, and its type may come
// last. The backslashes are those of JSON stringified into a string field.
const AUTH_FIELD = new RegExp(
  `"(?:type|event|action|method|op|cmd|command)\\\\{0,8}"\\s{0,8}:\\s{0,8}\\\\{0,8}"(${AUTH_NAMES})\\\\{0,8}"`,
  'i',
);
/** Engine.io / socket.io packet type, namespace and ack id ahead of the JSON. */
const PACKET_PREFIX = /^\d{1,8}-?(?:\/[^,[{]{0,128},)?\d{0,12}(?=[[{])/;
/** `AUTH token`, `["auth","token"]`, `42["authenticate",…]`. */
const AUTH_LEAD = new RegExp(
  `^\\s{0,8}(?:\\d{1,8}-?(?:\\/[^,[{]{0,128},)?\\d{0,12})?(?:\\[\\s{0,8}")?(${AUTH_NAMES})(?![\\w-])`,
  'i',
);
const SOCKET_IO_CONNECT = /^40(?:$|[/{])/;
const NAME_SHAPE = /^[A-Za-z][\w.:-]{0,39}$/;
/** Long enough to be an opaque token; shorter runs are never one. */
const WORD = /[\w+=%-]{16,}/g;
const URL_IN_REASON = /(?:wss?|https?):\/\/[^\s"'<>]+/gi;
/** Class names and error constants that the shape of an opaque token also fits. */
const ERROR_NAME =
  /^(?:[A-Za-z]+(?:Exception|Error)|[A-Z]+\d{0,2}(?:_[A-Z]+\d{0,2}){2,})$/;
/** Credential names too ordinary to be secrets outside a socket frame. */
const FRAME_SECRET_KEYS = new Set(['ticket', 'jwt', 'sessionkey', 'listenkey']);
// `key:` or `key=`, quoted or not, also in JSON that was stringified again.
const TEXT_KEY =
  /(?<![\w.-])([\w.-]{1,64})(?:\\{0,8}["'])?\s{0,4}[=:]\s{0,4}(?:\\{0,8}["'])?/g;
const SCALAR = /[^\s&"',;{}[\]\\]+/y;

export type FrameContent = Pick<
  SocketFrame,
  'kind' | 'bytes' | 'preview' | 'auth'
>;

export function utf8Length(text: string): number {
  const first = text.search(/[\u0080-\uffff]/);
  if (first === -1) {
    return text.length;
  }
  let bytes = first;
  for (let i = first; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (
      code >= 0xd800 &&
      code < 0xdc00 &&
      text.charCodeAt(i + 1) >= 0xdc00 &&
      text.charCodeAt(i + 1) < 0xe000
    ) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function parseBody(text: string): { prefix: string; value: unknown } | null {
  if (text.length > MAX_PARSED_CHARS) {
    return null;
  }
  const prefix = PACKET_PREFIX.exec(text)?.[0] ?? '';
  const body = text.slice(prefix.length).trim();
  if (!body.startsWith('{') && !body.startsWith('[')) {
    return null;
  }
  try {
    return { prefix, value: JSON.parse(body) as unknown };
  } catch {
    return null;
  }
}

/** The type or event name of a first frame; `''` when it declares none. */
function declaredName(text: string): string {
  const parsed = parseBody(text);
  if (!parsed) {
    return '';
  }
  const { prefix, value } = parsed;
  let name: unknown;
  if (Array.isArray(value)) {
    // Only a socket.io event names itself by position; elsewhere it is data.
    name = prefix.startsWith('4') ? value[0] : undefined;
  } else if (typeof value === 'object' && value !== null) {
    const fields = value as { type?: unknown; event?: unknown };
    name = fields.type ?? fields.event;
  }
  return typeof name === 'string' && NAME_SHAPE.test(name) ? name : '';
}

function authName(text: string, first: boolean): string | undefined {
  if (SOCKET_IO_CONNECT.test(text)) {
    return 'connect';
  }
  const match = AUTH_LEAD.exec(text) ?? AUTH_FIELD.exec(text);
  if (match) {
    return match[1];
  }
  return first ? declaredName(text) : undefined;
}

function maskWords(text: string): string {
  return text.replace(WORD, (word) =>
    isOpaqueSegment(word) ? REDACTED : word,
  );
}

function isFrameSecretKey(key: string): boolean {
  return FRAME_SECRET_KEYS.has(key.toLowerCase().replace(/[-_.]/g, ''));
}

/**
 * What `redactBounded` and `redactText` leave in text: the values of the frame's
 * own secret names, and objects or arrays under any secret name. Where such a
 * container ends is unknown without parsing, so the text stops there.
 */
function hideKeyedSecrets(text: string): string {
  let out = '';
  let copied = 0;
  TEXT_KEY.lastIndex = 0;
  for (let m = TEXT_KEY.exec(text); m; m = TEXT_KEY.exec(text)) {
    const key = m[1] ?? '';
    const own = isFrameSecretKey(key);
    if (!own && !isSecretKey(key)) {
      continue;
    }
    const start = m.index + m[0].length;
    const next = text.charAt(start);
    if (next === '{' || (next === '[' && !text.startsWith(REDACTED, start))) {
      return out + text.slice(copied, start) + REDACTED;
    }
    SCALAR.lastIndex = start;
    const value = own ? SCALAR.exec(text)?.[0] : undefined;
    if (value) {
      out += text.slice(copied, start) + REDACTED;
      copied = start + value.length;
      TEXT_KEY.lastIndex = copied;
    }
  }
  return out + text.slice(copied);
}

/**
 * Array items carry no key to judge them by, so their shape has to. Also hides
 * the frame's own secret names.
 */
function maskPositional(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) =>
      typeof item === 'string' ? maskWords(item) : maskPositional(item),
    );
  }
  if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (isFrameSecretKey(key) && item !== null) {
        Object.defineProperty(value, key, { value: REDACTED });
      } else if (typeof item === 'object' && item !== null) {
        Object.defineProperty(value, key, { value: maskPositional(item) });
      }
    }
  }
  return value;
}

function freeTextPreview(text: string): string {
  let head = text.slice(0, SCRUB_WINDOW_CHARS);
  const cut = text.length > SCRUB_WINDOW_CHARS;
  if (cut) {
    let end = head.length;
    while (end > 0 && !WINDOW_DELIMITERS.includes(head.charAt(end - 1))) {
      end--;
    }
    // A token split by the window is unrecognisable. It could only reach the
    // preview if redaction ahead of it shrank the text, so it is dropped.
    if (end > MAX_PREVIEW_CHARS) {
      head = head.slice(0, end);
    }
  }
  // Containers are cut first: `redactText` would take their opening bracket for
  // the whole value.
  const clean = maskWords(redactText(hideKeyedSecrets(head)));
  return cut && clean.length <= MAX_PREVIEW_CHARS
    ? clean + TRUNCATED_SUFFIX
    : truncate(clean, MAX_PREVIEW_CHARS);
}

function textPreview(text: string): string {
  const parsed = parseBody(text);
  if (!parsed) {
    return freeTextPreview(text);
  }
  const clean = maskPositional(redactBounded(parsed.value));
  return truncate(
    redactText(parsed.prefix) + hideKeyedSecrets(JSON.stringify(clean)),
    MAX_PREVIEW_CHARS,
  );
}

/**
 * What is kept of a message. `first` marks the first text frame in its
 * direction, which is treated as authentication; without `withPreview` no
 * payload is kept. `null` for a value no socket sends or delivers.
 */
export function describeFrame(
  data: unknown,
  first: boolean,
  withPreview = true,
): FrameContent | null {
  if (typeof data === 'string') {
    const bytes = utf8Length(data);
    const auth = authName(data, first);
    if (auth !== undefined) {
      return { kind: 'text', bytes, auth };
    }
    return withPreview
      ? { kind: 'text', bytes, preview: textPreview(data) }
      : { kind: 'text', bytes };
  }
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return { kind: 'binary', bytes: data.byteLength };
  }
  if (typeof data === 'object' && data !== null) {
    // A Blob: its size is known without reading it.
    const { size } = data as { size?: unknown };
    if (typeof size === 'number' && Number.isFinite(size) && size >= 0) {
      return { kind: 'binary', bytes: size };
    }
  }
  return null;
}

/** A close reason or failure message: server text, and it may quote the URL. */
export function scrubReason(reason: string): string {
  const urls = reason
    .slice(0, MAX_REASON_INPUT_CHARS)
    .replace(URL_IN_REASON, (url) => redactUrlLike(url));
  const masked = redactText(urls).replace(WORD, (word) =>
    !ERROR_NAME.test(word) && isOpaqueSegment(word) ? REDACTED : word,
  );
  return truncate(masked, MAX_REASON_CHARS);
}
