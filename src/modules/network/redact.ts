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
const KEY_START = /([\w.-]{1,64})\s{0,4}[=:]\s{0,4}["']?/g;
const VALUE = /[^\s&"',;]+/y;
const JSON_PAIR =
  /(["'])([\w.-]{1,64})\1(\s{0,4}:\s{0,4})(?:"([^"]*)"|'([^']*)'|([\w.+-]{1,200}))/g;

/**
 * Secret `key=value` / `key: value` pairs. Scanned by hand rather than with
 * one regex so that a non-secret key (`failed: password=x`) does not swallow
 * the pair behind it.
 */
function redactKeyValues(text: string): string {
  let out = '';
  let copied = 0;
  KEY_START.lastIndex = 0;
  for (let m = KEY_START.exec(text); m; m = KEY_START.exec(text)) {
    const start = m.index + m[0].length;
    if (!isSecretKey(m[1] ?? '')) {
      continue;
    }
    VALUE.lastIndex = start;
    const value = VALUE.exec(text)?.[0];
    if (value === undefined) {
      continue;
    }
    const end = start + value.length;
    if (
      SCHEME_WORD.test(value) &&
      REDACTED_AHEAD.test(text.slice(end, end + 12))
    ) {
      continue;
    }
    out += text.slice(copied, start) + REDACTED;
    copied = end;
    KEY_START.lastIndex = end;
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
  return redactKeyValues(scrubbed).replace(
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
