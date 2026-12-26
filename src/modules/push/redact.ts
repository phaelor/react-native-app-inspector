import {
  REDACTED,
  TRUNCATED_SUFFIX,
  redactBounded,
  redactText,
  redactUrlLike,
} from '../network/redact';

const MAX_TEXT_CHARS = 500;
/** Scrubbed window, wider than the cap so a token is not cut in half first. */
const TEXT_WINDOW = 2000;
const MAX_DATA_CHARS = 1000;
/** JSON text in `data` longer than this is not parsed, only measured. */
const MAX_JSON_CHARS = 20_000;
/** JSON text inside JSON text is opened this many times. */
const MAX_JSON_NESTING = 3;
const UNREAD_JSON = '[unreadable JSON text]';
const MAX_KEYS = 30;
const MAX_SAVED_KEYS = 10;
const MAX_SAVED_KEY_CHARS = 40;

const TOKEN_RUN = /[A-Za-z0-9+/_-]{32,}={0,2}/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WHOLE_URL = /^(?:[a-z][a-z0-9+.-]{0,63}:\/\/|\/)\S*$/i;
const JSON_START = /^\s*[{[]/;
/** Only a quoted key can name a secret: `[Sale] 50% off` has none. */
const QUOTED_KEY = /["']\s*:/;
/** JSON text stringified again: a string literal with `\"key\":` inside. */
const ENCODED_START = /^\s*"/;
const ESCAPED_QUOTED_KEY = /\\["']\s*:/;
// The bounded scheme keeps the scan linear.
const LINK_IN_TEXT =
  /[a-z][a-z0-9+.-]{0,63}:\/\/[^\s"'<>`\u3000-\u303f\uff00-\uff20]+/gi;
/** Written with no space after a link in Chinese and Japanese text. */
const WIDE_PUNCTUATION = /[\u3000-\u303f\uff00-\uff20]/;
/** Punctuation that ends a sentence, not the link in it. */
const LINK_TAIL = '.,;:!?)]}>\'"…»”’*|~^–—';
const UUID_INSIDE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Long hex or base64; slugs and SCREAMING_CASE names are left alone. */
function isToken(run: string): boolean {
  if (run.length < 32 || UUID.test(run)) {
    return false;
  }
  if (/^[0-9a-f]+$/i.test(run)) {
    return true;
  }
  if (!/\d/.test(run) || !/[A-Za-z]/.test(run)) {
    return false;
  }
  return !/[-_]/.test(run) || (/[a-z]/.test(run) && /[A-Z]/.test(run));
}

export function maskTokens(text: string): string {
  return text.replace(TOKEN_RUN, (run) => {
    // `+` or padding mark base64; otherwise `/` separates path segments.
    if (run.includes('+') || run.endsWith('=')) {
      return isToken(run) ? REDACTED : run;
    }
    return run
      .split('/')
      .map((part) => (isToken(part) ? REDACTED : part))
      .join('/');
  });
}

/** `redactUrlLike` on one link, without the punctuation that follows it. */
function scrubLink(link: string): string {
  let end = link.length;
  while (
    end > 0 &&
    LINK_TAIL.includes(link.charAt(end - 1)) &&
    // The `]` of an earlier `[redacted]` belongs to the link.
    !link.endsWith(REDACTED, end)
  ) {
    end--;
  }
  return redactUrlLike(link.slice(0, end), false) + link.slice(end);
}

/** Masks token-like path segments of a link, alone or inside a sentence. */
function scrubLinks(text: string): string {
  const url = text.trim();
  return WHOLE_URL.test(url) && !WIDE_PUNCTUATION.test(url)
    ? scrubLink(url)
    : text.replace(LINK_IN_TEXT, scrubLink);
}

export interface CleanText {
  text?: string;
  cut: boolean;
}

/** Title, body and the short labels: bounded, redacted, then capped. */
export function cleanText(
  raw: unknown,
  maxChars: number = MAX_TEXT_CHARS,
): CleanText {
  if (typeof raw !== 'string' || raw === '') {
    return { cut: false };
  }
  let window = raw.slice(0, TEXT_WINDOW);
  if (raw.length > TEXT_WINDOW) {
    // Half a token at the edge would no longer look like one.
    let end = window.length;
    while (end > 0 && !/\s/.test(window.charAt(end - 1))) {
      end--;
    }
    window = end > 0 ? window.slice(0, end) : window;
  }
  const clean = maskTokens(scrubLinks(redactText(window)));
  const cut = raw.length > TEXT_WINDOW || clean.length > maxChars;
  return {
    text:
      clean.length > maxChars
        ? clean.slice(0, maxChars) + TRUNCATED_SUFFIX
        : clean,
    cut,
  };
}

interface Budget {
  left: number;
  cut: boolean;
}

/** A plain own property even for `__proto__`. */
function define(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEncodedJson(text: string): boolean {
  return ENCODED_START.test(text) && ESCAPED_QUOTED_KEY.test(text);
}

function isKeyedJson(text: string): boolean {
  return (
    (JSON_START.test(text) && QUOTED_KEY.test(text)) || isEncodedJson(text)
  );
}

function unread(budget: Budget): string {
  budget.left -= UNREAD_JSON.length;
  budget.cut = true;
  return UNREAD_JSON;
}

/**
 * The text scrub does not see that an object or array sits under a secret key,
 * so JSON text is parsed, or dropped when it cannot be.
 */
function finishJson(text: string, budget: Budget, nesting: number): unknown {
  if (nesting < MAX_JSON_NESTING) {
    try {
      return finish(redactBounded(JSON.parse(text)), budget, nesting + 1);
    } catch {
      // Cut or malformed.
    }
  }
  return unread(budget);
}

/**
 * The decoded text goes on as it is: another text scrub would break its
 * structure. `undefined` when there is no JSON inside, only quoted prose.
 */
function finishEncoded(text: string, budget: Budget, nesting: number): unknown {
  let inner: unknown;
  try {
    inner = JSON.parse(text);
  } catch {
    return unread(budget);
  }
  if (typeof inner !== 'string' || !isKeyedJson(inner)) {
    return undefined;
  }
  return nesting < MAX_JSON_NESTING
    ? finish(inner, budget, nesting + 1)
    : unread(budget);
}

/** Masks every string of an already bounded copy and applies the data budget. */
function finish(value: unknown, budget: Budget, nesting = 0): unknown {
  if (typeof value === 'string') {
    if (JSON_START.test(value) && QUOTED_KEY.test(value)) {
      return finishJson(value, budget, nesting);
    }
    if (isEncodedJson(value)) {
      const decoded = finishEncoded(value, budget, nesting);
      if (decoded !== undefined) {
        return decoded;
      }
    }
    const clean = maskTokens(scrubLinks(value));
    if (clean.length <= budget.left) {
      budget.left -= clean.length;
      return clean;
    }
    // Key names can overdraw the budget, and a negative end would keep text.
    const kept = clean.slice(0, Math.max(0, budget.left)) + TRUNCATED_SUFFIX;
    budget.left = 0;
    budget.cut = true;
    return kept;
  }
  if (Array.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value) {
      if (budget.left <= 0) {
        budget.cut = true;
        break;
      }
      items.push(finish(item, budget, nesting));
    }
    return items;
  }
  if (isObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) {
      if (budget.left <= 0) {
        budget.cut = true;
        break;
      }
      const name = maskTokens(key);
      budget.left -= name.length;
      define(out, name, finish(value[key], budget, nesting));
    }
    return out;
  }
  budget.left -= String(value).length;
  return value;
}

interface Expanded {
  value: unknown;
  /** Set when a string was too long to parse and was dropped. */
  cut: boolean;
}

/**
 * FCM data values are strings, often JSON. Parsed first, so that the keys
 * inside are redacted like any other key.
 */
function parseJsonText(text: string, nesting = 0): Expanded {
  const encoded = isEncodedJson(text);
  const first = text.trimStart().charAt(0);
  if (!encoded && first !== '{' && first !== '[') {
    return { value: text, cut: false };
  }
  if (text.length > MAX_JSON_CHARS) {
    return { value: `[JSON text, ${text.length} characters]`, cut: true };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return encoded
      ? { value: UNREAD_JSON, cut: true }
      : { value: text, cut: false };
  }
  if (!encoded) {
    return { value: parsed, cut: false };
  }
  if (typeof parsed !== 'string' || !isKeyedJson(parsed)) {
    return { value: text, cut: false };
  }
  return nesting < MAX_JSON_NESTING
    ? parseJsonText(parsed, nesting + 1)
    : { value: UNREAD_JSON, cut: true };
}

/**
 * One level only: the string values of a plain object, or `data` itself.
 * Getters are carried over unread, and anything else is left to
 * `redactBounded`.
 */
function expandJson(data: unknown): Expanded {
  if (typeof data === 'string') {
    return parseJsonText(data);
  }
  try {
    if (!isObject(data)) {
      return { value: data, cut: false };
    }
    const proto = Object.getPrototypeOf(data) as unknown;
    if (proto !== Object.prototype && proto !== null) {
      return { value: data, cut: false };
    }
    const out = {};
    let count = 0;
    let cut = false;
    for (const key in data) {
      const descriptor = Object.getOwnPropertyDescriptor(data, key);
      if (!descriptor) {
        continue;
      }
      if (typeof descriptor.value === 'string') {
        const parsed = parseJsonText(descriptor.value);
        cut = cut || parsed.cut;
        define(out, key, parsed.value);
      } else {
        Object.defineProperty(out, key, descriptor);
      }
      // One past the limit, so that `redactBounded` marks the rest.
      if (++count > MAX_KEYS) {
        break;
      }
    }
    return { value: out, cut };
  } catch {
    return { value: data, cut: false };
  }
}

function countKeys(data: unknown): number {
  try {
    return isObject(data) ? Object.keys(data).length : 0;
  } catch {
    return 0;
  }
}

export interface CleanData {
  data?: unknown;
  keys: string[];
  keyCount: number;
  cut: boolean;
}

export function cleanData(raw: unknown): CleanData {
  if (raw === undefined || raw === null || raw === '') {
    return { keys: [], keyCount: 0, cut: false };
  }
  const expanded = expandJson(raw);
  const source = typeof raw === 'string' ? expanded.value : raw;
  const safe = redactBounded(expanded.value);
  // A class instance comes back as a placeholder string: it has no keys.
  const shown = isObject(safe) ? Object.keys(safe) : [];
  const keyCount = shown.length > 0 ? countKeys(source) : 0;
  const budget: Budget = { left: MAX_DATA_CHARS, cut: false };
  return {
    data: finish(safe, budget),
    keys: shown.slice(0, MAX_KEYS).map(maskTokens),
    keyCount,
    cut: budget.cut || expanded.cut || keyCount > MAX_KEYS,
  };
}

function isPlainName(key: unknown): key is string {
  return (
    typeof key === 'string' &&
    key.length <= MAX_SAVED_KEY_CHARS &&
    /[A-Za-z]/.test(key) &&
    !/\d{6}/.test(key) &&
    !key.includes('@') &&
    !key.includes(REDACTED) &&
    !UUID_INSIDE.test(key) &&
    maskTokens(redactText(key)) === key
  );
}

/**
 * Key names are saved without their values, so one that could itself be a
 * value (a phone, an address, an id) is left out.
 */
export function savedDataKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.slice(0, MAX_KEYS).filter(isPlainName).slice(0, MAX_SAVED_KEYS);
}
