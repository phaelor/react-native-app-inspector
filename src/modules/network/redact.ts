export const REDACTED = '[redacted]';
export const TRUNCATED_SUFFIX = '…[truncated]';
export const DEFAULT_MAX_BODY_BYTES = 32 * 1024;

/**
 * Exact (normalised) key names that always hold a secret. Substring matching
 * was tried first and over-redacted: `pin` hit `shipping`, `auth` hit
 * `author`, `refresh` hit `refreshedAt`.
 */
const SECRET_KEYS = new Set([
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'apikey',
  'authorization',
  'proxyauthorization',
  'auth',
  'credential',
  'credentials',
  'sessionid',
  'sessiontoken',
  'cookie',
  'setcookie',
  'signature',
  'privatekey',
  'clientsecret',
  'csrf',
  'csrftoken',
  'xsrf',
  'xsrftoken',
  'otp',
  'cvv',
  'cvc',
  'cardnumber',
  'pan',
  'pin',
  'pincode',
]);

/**
 * Compound names ending in one of these are secrets too (`userPassword`,
 * `x-api-key`, `authToken`), while `tokenExpiry` or `passwordRules` are not.
 * `credentials` is deliberately exact-only: `Access-Control-Allow-Credentials`
 * is a plain CORS header.
 */
const SECRET_SUFFIXES = [
  'password',
  'secret',
  'token',
  'apikey',
  'cookie',
  'signature',
  'privatekey',
];

/** Extra names that only mean a secret in a query string (`?key=`, `?sig=`). */
const SECRET_QUERY_KEYS = new Set([
  'key',
  'sig',
  'sas',
  'jwt',
  'bearer',
  'authcode',
  'oobcode',
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-_\s.]/g, '');
}

export function isSecretKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return (
    SECRET_KEYS.has(normalized) ||
    SECRET_SUFFIXES.some(
      (suffix) =>
        normalized.length > suffix.length && normalized.endsWith(suffix),
    )
  );
}

function isSecretQueryKey(key: string): boolean {
  return SECRET_QUERY_KEYS.has(normalizeKey(key)) || isSecretKey(key);
}

/** Deep-copy `value`, replacing secret keys' values with {@link REDACTED}. */
export function redactValue(
  value: unknown,
  seen = new WeakSet<object>(),
): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    return '[circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  // Error, Date, Map, class instances: no key/value shape worth redacting.
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    return String(value);
  }

  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = isSecretKey(key) ? REDACTED : redactValue(item, seen);
  }
  return out;
}

export function redactRecord(
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!data) {
    return data;
  }
  const out = redactValue(data);
  return typeof out === 'object' && out !== null && !Array.isArray(out)
    ? (out as Record<string, unknown>)
    : { value: out };
}

// Their value is a URL, and servers commonly echo the request URL back in
// `Location`, secret query parameters included.
const URL_HEADERS = new Set(['location', 'content-location', 'referer']);

/** Copy of `headers` with secret values replaced; `undefined` when empty. */
export function redactHeaders(
  headers: Record<string, unknown> | null | undefined,
): Record<string, string> | undefined {
  if (!headers) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (isSecretKey(name)) {
      out[name] = REDACTED;
    } else if (URL_HEADERS.has(name.toLowerCase())) {
      out[name] = redactUrl(String(value));
    } else {
      out[name] = String(value);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A malformed escape (`%E0%A4%A`) must not throw out of the capture path. */
function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Deepest redirect-in-a-redirect (`?next=…?return=…`) that is looked into. */
const MAX_NESTED_URL_DEPTH = 3;

/** `a=1&token=x` with the values of secret names replaced. */
function redactPairs(params: string, depth: number): string {
  return params
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1) {
        return pair;
      }
      const name = pair.slice(0, eq);
      if (isSecretQueryKey(safeDecode(name))) {
        return `${name}=${REDACTED}`;
      }
      // `?next=https%3A%2F%2Fb.com%2Fcb%3Ftoken%3D…` carries a whole URL.
      if (depth < MAX_NESTED_URL_DEPTH) {
        const value = pair.slice(eq + 1);
        const decoded = safeDecode(value);
        if (decoded.includes('://')) {
          const clean = redactUrlAt(decoded, depth + 1);
          if (clean !== decoded) {
            return `${name}=${decoded === value ? clean : encodeURIComponent(clean)}`;
          }
        }
      }
      return pair;
    })
    .join('&');
}

/**
 * OAuth implicit flows put tokens in the fragment (`#access_token=…`) and
 * hash routers in a query behind it (`#/cb?token=…`).
 */
function redactFragment(fragment: string, depth: number): string {
  const queryStart = fragment.indexOf('?');
  return queryStart === -1
    ? redactPairs(fragment, depth)
    : `${fragment.slice(0, queryStart)}?${redactPairs(fragment.slice(queryStart + 1), depth)}`;
}

// The authority ends at the first `/`, `?` or `#`, so an `@` in a query or a
// path (`?email=a@b.com`) is never mistaken for userinfo.
const USERINFO = /^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i;

function redactUrlAt(url: string, depth: number): string {
  const clean = url.replace(
    USERINFO,
    (_match, scheme: string) => `${scheme}${REDACTED}@`,
  );
  const hashStart = clean.indexOf('#');
  const beforeHash = hashStart === -1 ? clean : clean.slice(0, hashStart);
  const queryStart = beforeHash.indexOf('?');
  const target =
    queryStart === -1
      ? beforeHash
      : `${beforeHash.slice(0, queryStart)}?${redactPairs(beforeHash.slice(queryStart + 1), depth)}`;
  return hashStart === -1
    ? target
    : `${target}#${redactFragment(clean.slice(hashStart + 1), depth)}`;
}

export function redactUrl(url: string): string {
  return redactUrlAt(url, 0);
}

const UUID_SEGMENT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_SEGMENT = /^[0-9a-f]{16,}$/i;
// Without an upper-case letter, digit or `+=_` a 24+ character run is a slug.
const BASE64ISH_SEGMENT = /^(?=.*[A-Z0-9+=_])[A-Za-z0-9+=_-]{24,}$/;
const LONG_DIGIT_SEGMENT = /^(?=.*\d)[A-Za-z0-9_-]{20,}$/;

const JWT_SEGMENT = /^eyJ[\w-]{5,}\.[\w-]{5,}(?:\.[\w-]*)?$/;

function looksOpaque(segment: string): boolean {
  return (
    UUID_SEGMENT.test(segment) ||
    HEX_SEGMENT.test(segment) ||
    BASE64ISH_SEGMENT.test(segment) ||
    LONG_DIGIT_SEGMENT.test(segment)
  );
}

/** Padding or `+` arrive percent-encoded (`…%3D%3D`), so test the decoded form too. */
function isOpaqueSegment(segment: string): boolean {
  if (JWT_SEGMENT.test(segment) || looksOpaque(segment)) {
    return true;
  }
  const decoded = safeDecode(segment);
  return decoded !== segment && looksOpaque(decoded);
}

/**
 * {@link redactUrl} plus path segments that look like an opaque token (UUID,
 * hex, base64, long id with digits) replaced by `:id`. For data written to
 * disk, where a reset or magic-link token in the path has no business living.
 * The live Network tab keeps the real short ids.
 */
export function scrubPersistedUrl(url: string): string {
  const redacted = redactUrl(url);
  const origin = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(redacted)?.[0] ?? '';
  const rest = redacted.slice(origin.length);
  const pathEnd = rest.search(/[?#]/);
  const path = pathEnd === -1 ? rest : rest.slice(0, pathEnd);
  const tail = pathEnd === -1 ? '' : rest.slice(pathEnd);
  const scrubbed = path
    .split('/')
    .map((segment) => (isOpaqueSegment(segment) ? ':id' : segment))
    .join('/');
  return `${origin}${scrubbed}${tail}`;
}

// Bounded scheme and whitespace keep every pattern linear on hostile input.
const URL_IN_TEXT = /[a-z][a-z0-9+.-]{0,15}:\/\/[^\s"'<>`]+/gi;
// `Basic` stays case-sensitive: lower-case "basic" opens too much prose.
const BEARER_OR_BASIC =
  /(?<![\w-])(?:([Bb]earer|BEARER)[\s:]{1,8}["']?[A-Za-z0-9._~+/=-]{8,}|(Basic|BASIC)\s{1,8}[A-Za-z0-9+/]{8,}={0,2})/g;
// Other schemes after an `Authorization:` header (`Token abc`, `Digest …`).
const AUTHORIZATION_SCHEME =
  /(authorization\s{0,4}[:=]\s{0,4}["']?)([A-Za-z][\w-]{0,30})\s{1,8}[^\s"',;]+/gi;
// What the scheme pass leaves behind: `Authorization: Token [redacted]`.
const SCHEME_WORD =
  /^(?:bearer|basic|token|digest|negotiate|apikey|hawk|hmac|oauth)$/i;
const REDACTED_AHEAD = /^\s{1,8}\[redacted\]/;
// A hyphen is a word boundary, so `\b` would restart the scan at every `-`.
const JWT = /(^|[^\w-])eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g;
// The quote may be escaped: the text may already have been through JSON.stringify.
const KEY_START = /([\w.-]{1,64})\s{0,4}[=:]\s{0,4}(\\{0,8}["'])?/g;
const VALUE = /[^\s&"',;]+/y;
const JSON_PAIR =
  /(["'])([\w.-]{1,64})\1(\s{0,4}:\s{0,4})(?:"((?:[^"\\]|\\[\s\S])*)(?:"|\\?$)|'((?:[^'\\]|\\[\s\S])*)(?:'|\\?$)|([\w.+-]{1,200}))/g;
// The same key inside JSON text that was stringified again: `\"token\":\"x\"`.
const ESCAPED_KEY =
  /(?<!\\)(\\{1,8}["'])([\w.-]{1,64})\1\s{0,4}:\s{0,4}(\\{1,8}["'])?/g;

/** End of a value opened by `quote`: its closing quote, or the end of the line. */
function quotedEnd(text: string, start: number, quote: string): number {
  const newline = text.indexOf('\n', start);
  const line = text.slice(start, newline === -1 ? text.length : newline);
  let at = line.indexOf(quote);
  // A deeper-escaped quote belongs to the value.
  while (at > 0 && line[at - 1] === '\\') {
    at = line.indexOf(quote, at + 1);
  }
  return start + (at === -1 ? line.length : at);
}

function valueEnd(text: string, start: number, quote?: string): number {
  if (quote) {
    return quotedEnd(text, start, quote);
  }
  VALUE.lastIndex = start;
  return start + (VALUE.exec(text)?.[0].length ?? 0);
}

/**
 * Secret `key=value` / `key: value` pairs. Scanned by hand rather than with
 * one regex so that a non-secret key (`failed: password=x`) does not swallow
 * the pair behind it.
 */
function redactPairsAt(
  pattern: RegExp,
  keyGroup: number,
  text: string,
): string {
  let out = '';
  let copied = 0;
  pattern.lastIndex = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (!isSecretKey(m[keyGroup] ?? '')) {
      continue;
    }
    const start = m.index + m[0].length;
    const end = valueEnd(text, start, m[keyGroup + 1]);
    if (
      end === start ||
      (SCHEME_WORD.test(text.slice(start, end)) &&
        REDACTED_AHEAD.test(text.slice(end, end + 12)))
    ) {
      continue;
    }
    out += text.slice(copied, start) + REDACTED;
    copied = end;
    pattern.lastIndex = end;
  }
  return out + text.slice(copied);
}

/**
 * Best-effort scrub of free text (console messages, error messages): URLs go
 * through {@link redactUrl}, `Bearer` / `Basic` credentials, JWTs and the
 * values of secret `key=value`, `key: value` and `"key":"value"` pairs are
 * replaced. Text has no structure to classify, so a secret in plain prose is
 * not caught.
 */
export function redactText(text: string): string {
  const scrubbed = text
    .replace(URL_IN_TEXT, (url) => redactUrl(url))
    .replace(
      BEARER_OR_BASIC,
      (_match, bearer?: string, basic?: string) =>
        `${bearer ?? basic} ${REDACTED}`,
    )
    .replace(
      AUTHORIZATION_SCHEME,
      (_match, prefix: string, scheme: string) =>
        `${prefix}${scheme} ${REDACTED}`,
    )
    .replace(JWT, (_match, prefix: string) => `${prefix}${REDACTED}`);
  const pairs = redactPairsAt(
    ESCAPED_KEY,
    2,
    redactPairsAt(KEY_START, 1, scrubbed),
  );
  return pairs.replace(
    JSON_PAIR,
    (
      match,
      quote: string,
      key: string,
      separator: string,
      double?: string,
      single?: string,
    ) => {
      if (!isSecretKey(key)) {
        return match;
      }
      const wrap = double !== undefined ? '"' : single !== undefined ? "'" : '';
      return `${quote}${key}${quote}${separator}${wrap}${REDACTED}${wrap}`;
    },
  );
}

export function truncate(text: string, maxBytes: number): string {
  if (text.length <= maxBytes) {
    return text;
  }
  return text.slice(0, maxBytes) + TRUNCATED_SUFFIX;
}

/** Redact per field, keeping the body readable as what went over the wire. */
function redactFormBody(text: string): string {
  return text
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1) {
        return pair;
      }
      const name = pair.slice(0, eq);
      return isSecretKey(safeDecode(name)) ? `${name}=${REDACTED}` : pair;
    })
    .join('&');
}

const FORM_BODY = /^[^\s{[]+=[^\s]*$/;

/** Redact and size-cap one captured body. Empty bodies yield `undefined`. */
export function sanitizeBody(
  body: unknown,
  maxBytes: number = DEFAULT_MAX_BODY_BYTES,
): unknown {
  if (body === undefined || body === null || body === '') {
    return undefined;
  }

  if (typeof body === 'object') {
    const name = (body as object).constructor?.name;
    if (
      name === 'Blob' ||
      name === 'FormData' ||
      name === 'ArrayBuffer' ||
      ArrayBuffer.isView(body as ArrayBufferView)
    ) {
      return `[${name ?? 'binary'}]`;
    }
    return capStructured(redactValue(body), maxBytes);
  }

  if (typeof body !== 'string') {
    return body;
  }

  const text = body.trim();
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      return capStructured(redactValue(JSON.parse(text)), maxBytes);
    } catch {
      // Not JSON after all — fall through to the raw-string path.
    }
  }
  if (FORM_BODY.test(text)) {
    return truncate(redactFormBody(body), maxBytes);
  }
  return truncate(body, maxBytes);
}

/** Past the cap, degrade to a truncated string so one body can't pin MBs. */
function capStructured(value: unknown, maxBytes: number): unknown {
  let serialized: string;
  try {
    serialized = JSON.stringify(value) ?? '';
  } catch {
    return truncate(String(value), maxBytes);
  }
  return serialized.length <= maxBytes ? value : truncate(serialized, maxBytes);
}

/** What lands on the timeline, in the Logs tab and on disk for one message. */
export const MAX_MESSAGE_CHARS = 2000;
/** Bounds the scrub itself: nothing past this could survive the cap anyway. */
const MAX_SCRUBBED_INPUT_CHARS = 20_000;

export function scrubText(
  text: string,
  maxChars: number = MAX_MESSAGE_CHARS,
): string {
  return truncate(
    redactText(text.slice(0, MAX_SCRUBBED_INPUT_CHARS)),
    maxChars,
  );
}

const MAX_URL_CHARS = 4096;
const UNREADABLE = '[unreadable]';

/**
 * A URL, or a path, from outside the library: userinfo, secret query and
 * fragment values and opaque path segments are scrubbed. Never throws.
 */
export function redactUrlLike(url: string): string {
  try {
    return truncate(
      scrubPersistedUrl(url.slice(0, MAX_URL_CHARS + 1)),
      MAX_URL_CHARS,
    );
  } catch {
    return UNREADABLE;
  }
}

const MAX_DEPTH = 4;
const MAX_NODES = 200;
const MAX_KEYS = 30;
const MAX_ITEMS = 30;
const MAX_KEY_CHARS = 100;
/** Text scrubbed per value, so many long strings cannot stall the caller. */
const MAX_TOTAL_CHARS = 40_000;

interface BoundedState {
  nodes: number;
  chars: number;
  /** Objects being walked now: a repeat on this path is a cycle. */
  path: object[];
}

function leafText(text: string, state: BoundedState): string {
  if (text === '') {
    return text;
  }
  const left = MAX_TOTAL_CHARS - state.chars;
  if (left <= 0) {
    return TRUNCATED_SUFFIX;
  }
  state.chars += Math.min(text.length, MAX_SCRUBBED_INPUT_CHARS);
  return text.length > left
    ? scrubText(text.slice(0, left)) + TRUNCATED_SUFFIX
    : scrubText(text);
}

function ownData(target: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}

/** First data value of `key` up the prototype chain; accessors are never called. */
function inheritedData(start: object | null, key: string): unknown {
  let current = start;
  for (let hops = 0; current !== null && hops < 8; hops++) {
    const found = ownData(current, key);
    if (found !== undefined) {
      return found;
    }
    current = Object.getPrototypeOf(current) as object | null;
  }
  return undefined;
}

function define(target: object, key: string, value: unknown): void {
  // Assignment would hit the `__proto__` setter; this makes a plain own property.
  Object.defineProperty(target, key.slice(0, MAX_KEY_CHARS), {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function readProperty(
  owner: object,
  key: string,
  depth: number,
  state: BoundedState,
): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  if (!descriptor) {
    return undefined;
  }
  return 'value' in descriptor
    ? visit(descriptor.value, depth, state)
    : '[Getter]';
}

function visitObject(
  value: object,
  depth: number,
  state: BoundedState,
): unknown {
  if (state.path.includes(value)) {
    return '[circular]';
  }
  if (value instanceof Error) {
    const name = inheritedData(value, 'name');
    const message = inheritedData(value, 'message');
    const label = typeof name === 'string' ? name : 'Error';
    return leafText(
      typeof message === 'string' && message ? `${label}: ${message}` : label,
      state,
    );
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? '[Invalid Date]'
      : value.toISOString();
  }

  const isArray = Array.isArray(value);
  const proto = Object.getPrototypeOf(value) as object | null;
  if (!isArray && proto !== Object.prototype && proto !== null) {
    // Map, Set, typed arrays, class instances: no keys read, no toString.
    const ctor = inheritedData(proto, 'constructor');
    const name = typeof ctor === 'function' ? ownData(ctor, 'name') : undefined;
    return `${typeof name === 'string' && name ? name.slice(0, 60) : 'Object'} {…}`;
  }
  if (depth >= MAX_DEPTH) {
    return isArray ? '[Array]' : '[Object]';
  }

  state.path.push(value);
  try {
    if (isArray) {
      const items: unknown[] = [];
      const length = (value as unknown[]).length;
      const shown = Math.min(length, MAX_ITEMS);
      for (let index = 0; index < shown; index++) {
        const item = readProperty(value, String(index), depth + 1, state);
        items.push(item === undefined ? null : item);
      }
      if (length > shown) {
        items.push(`…${length - shown} more`);
      }
      return items;
    }

    const out: Record<string, unknown> = {};
    let count = 0;
    for (const key in value) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) {
        continue;
      }
      if (count === MAX_KEYS) {
        define(out, '…', 'more keys');
        break;
      }
      count++;
      define(
        out,
        key,
        isSecretKey(key)
          ? REDACTED
          : readProperty(value, key, depth + 1, state),
      );
    }
    return out;
  } finally {
    state.path.pop();
  }
}

function visit(value: unknown, depth: number, state: BoundedState): unknown {
  if (++state.nodes > MAX_NODES) {
    return '[truncated]';
  }
  try {
    switch (typeof value) {
      case 'string':
        return leafText(value, state);
      case 'number':
        return Number.isFinite(value) ? value : String(value);
      case 'boolean':
      case 'undefined':
        return value;
      case 'bigint':
        return `${value}n`;
      case 'symbol':
        return value.toString();
      case 'function': {
        const name = ownData(value, 'name');
        return `[Function${typeof name === 'string' && name ? ` ${name.slice(0, 60)}` : ''}]`;
      }
      default:
        return value === null || typeof value !== 'object'
          ? null
          : visitObject(value, depth, state);
    }
  } catch {
    // A throwing Proxy trap, getter on a prototype or revoked proxy.
    return UNREADABLE;
  }
}

/**
 * Copies an arbitrary value into plain, JSON-safe data of bounded size:
 * depth 4, 200 nodes, 30 keys and 30 items per container. Reads own data
 * properties only (an accessor prints `[Getter]`), never calls `toString`,
 * and never throws. Secret keys have their value replaced with
 * {@link REDACTED}. Unlike {@link redactValue} this is safe on input the app
 * does not control: cycles, hostile Proxies, a `__proto__` key, huge arrays.
 */
export function redactBounded(value: unknown): unknown {
  return visit(value, 0, {
    nodes: 0,
    chars: 0,
    path: [],
  });
}
