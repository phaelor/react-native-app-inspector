import type { NetworkGraphqlInfo, NetworkLogEntry } from '../../core/types';
import { mapMultipart, redactText } from './redact';

type OperationType = NonNullable<NetworkGraphqlInfo['type']>;

interface Operation {
  type: OperationType;
  name?: string;
  field?: string;
}

const MAX_DOCUMENT_CHARS = 65_536;
const MAX_OPERATIONS = 64;
const MAX_BATCH_SCANNED = 50;
const MAX_NAME_CHARS = 80;
const MAX_CODE_CHARS = 64;

const HASH = 35;
const QUOTE = 34;
const BACKSLASH = 92;
const COMMA = 44;
const BOM = 0xfeff;

const isNameStart = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
const isNameChar = (code: number): boolean =>
  isNameStart(code) || (code >= 48 && code <= 57);

/**
 * A hand-written scanner over the first 64 KB of a document: it reads the
 * operation header and the first field, and skips the rest by brace depth.
 * No regular expression runs over the text, so hostile input stays linear.
 */
class Scanner {
  pos = 0;
  private readonly end: number;

  constructor(private readonly text: string) {
    this.end = Math.min(text.length, MAX_DOCUMENT_CHARS);
  }

  atEnd(): boolean {
    return this.pos >= this.end;
  }

  peek(): number {
    return this.pos < this.end ? this.text.charCodeAt(this.pos) : -1;
  }

  skipIgnored(): void {
    while (this.pos < this.end) {
      const code = this.text.charCodeAt(this.pos);
      if (code <= 32 || code === COMMA || code === BOM) {
        this.pos++;
      } else if (code === HASH) {
        while (this.pos < this.end && !this.atLineEnd()) {
          this.pos++;
        }
      } else {
        return;
      }
    }
  }

  private atLineEnd(): boolean {
    const code = this.text.charCodeAt(this.pos);
    return code === 10 || code === 13;
  }

  atSpread(): boolean {
    return this.text.startsWith('...', this.pos);
  }

  readName(): string | undefined {
    if (!isNameStart(this.peek())) {
      return undefined;
    }
    const start = this.pos;
    while (this.pos < this.end && isNameChar(this.text.charCodeAt(this.pos))) {
      this.pos++;
    }
    return this.text.slice(start, this.pos);
  }

  /** Step over a string or block string whose opening quote is at `pos`. */
  private skipString(): boolean {
    if (this.text.startsWith('"""', this.pos)) {
      this.pos += 3;
      while (this.pos < this.end) {
        if (this.text.startsWith('\\"""', this.pos)) {
          this.pos += 4;
        } else if (this.text.startsWith('"""', this.pos)) {
          this.pos += 3;
          return true;
        } else {
          this.pos++;
        }
      }
      return false;
    }
    this.pos++;
    while (this.pos < this.end) {
      const code = this.text.charCodeAt(this.pos);
      if (code === BACKSLASH) {
        this.pos += 2;
      } else if (code === QUOTE) {
        this.pos++;
        return true;
      } else if (code === 10 || code === 13) {
        return false;
      } else {
        this.pos++;
      }
    }
    return false;
  }

  /** Step over a balanced `open … close` group starting at `pos`. */
  skipGroup(open: number, close: number): boolean {
    let depth = 0;
    while (this.pos < this.end) {
      const code = this.text.charCodeAt(this.pos);
      if (code === QUOTE) {
        if (!this.skipString()) {
          return false;
        }
        continue;
      }
      if (code === HASH) {
        this.skipIgnored();
        continue;
      }
      this.pos++;
      if (code === open) {
        depth++;
      } else if (code === close && --depth === 0) {
        return true;
      }
    }
    return false;
  }
}

const OPEN_BRACE = 123;
const CLOSE_BRACE = 125;
const OPEN_PAREN = 40;
const CLOSE_PAREN = 41;
const AT = 64;
const COLON = 58;

/** The first top-level field of the selection set that starts at `pos`. */
function firstField(scanner: Scanner): string | undefined {
  const start = scanner.pos;
  scanner.pos++;
  scanner.skipIgnored();
  let field = scanner.readName();
  if (field !== undefined) {
    scanner.skipIgnored();
    if (scanner.peek() === COLON) {
      scanner.pos++;
      scanner.skipIgnored();
      field = scanner.readName() ?? field;
    }
  }
  scanner.pos = start;
  return field;
}

/**
 * Whether the braces at `pos` open a selection set. A bare `{…}` has no
 * keyword to go by, and REST filters come in braces too (`{"a":1}`,
 * `{ price > 5 }`).
 */
function opensSelection(scanner: Scanner): boolean {
  const start = scanner.pos;
  scanner.pos++;
  scanner.skipIgnored();
  let valid = scanner.atSpread();
  if (!valid && scanner.readName() !== undefined) {
    scanner.skipIgnored();
    valid = true;
    if (scanner.peek() === COLON) {
      scanner.pos++;
      scanner.skipIgnored();
      valid = scanner.readName() !== undefined || scanner.atEnd();
      scanner.skipIgnored();
    }
    const next = scanner.peek();
    valid =
      valid &&
      (scanner.atEnd() ||
        next === OPEN_PAREN ||
        next === OPEN_BRACE ||
        next === CLOSE_BRACE ||
        next === AT ||
        isNameStart(next) ||
        scanner.atSpread());
  }
  scanner.pos = start;
  return valid;
}

function parseOperations(text: string): Operation[] {
  const scanner = new Scanner(text);
  const operations: Operation[] = [];
  while (operations.length < MAX_OPERATIONS) {
    scanner.skipIgnored();
    if (scanner.atEnd()) {
      break;
    }
    if (scanner.peek() === OPEN_BRACE) {
      if (!opensSelection(scanner)) {
        return operations;
      }
      operations.push({ type: 'query', field: firstField(scanner) });
      if (!scanner.skipGroup(OPEN_BRACE, CLOSE_BRACE)) {
        break;
      }
      continue;
    }
    const keyword = scanner.readName();
    if (keyword === 'fragment') {
      scanner.skipIgnored();
      scanner.readName();
      scanner.skipIgnored();
      scanner.readName();
      scanner.skipIgnored();
      scanner.readName();
      if (!skipDirectives(scanner) || scanner.peek() !== OPEN_BRACE) {
        return operations;
      }
      if (!scanner.skipGroup(OPEN_BRACE, CLOSE_BRACE)) {
        break;
      }
      continue;
    }
    if (
      keyword !== 'query' &&
      keyword !== 'mutation' &&
      keyword !== 'subscription'
    ) {
      return operations;
    }
    scanner.skipIgnored();
    const name = scanner.readName();
    scanner.skipIgnored();
    if (
      scanner.peek() === OPEN_PAREN &&
      !scanner.skipGroup(OPEN_PAREN, CLOSE_PAREN)
    ) {
      return operations;
    }
    if (!skipDirectives(scanner) || scanner.peek() !== OPEN_BRACE) {
      return operations;
    }
    operations.push({ type: keyword, name, field: firstField(scanner) });
    if (!scanner.skipGroup(OPEN_BRACE, CLOSE_BRACE)) {
      break;
    }
  }
  return operations;
}

/** Step over `@name(args)` directives; false when one is malformed. */
function skipDirectives(scanner: Scanner): boolean {
  scanner.skipIgnored();
  while (scanner.peek() === AT) {
    scanner.pos++;
    if (scanner.readName() === undefined) {
      return false;
    }
    scanner.skipIgnored();
    if (
      scanner.peek() === OPEN_PAREN &&
      !scanner.skipGroup(OPEN_PAREN, CLOSE_PAREN)
    ) {
      return false;
    }
    scanner.skipIgnored();
  }
  return true;
}

const cleanName = (value: string, max: number): string =>
  redactText(value.slice(0, max));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function persistedHash(extensions: unknown): string | undefined {
  if (!isRecord(extensions) || !isRecord(extensions.persistedQuery)) {
    return undefined;
  }
  const hash = extensions.persistedQuery.sha256Hash;
  return typeof hash === 'string' ? hash : undefined;
}

function validName(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0) {
    return undefined;
  }
  const scanner = new Scanner(value.slice(0, MAX_NAME_CHARS + 1));
  const name = scanner.readName();
  return name !== undefined && scanner.atEnd() && name.length <= MAX_NAME_CHARS
    ? name
    : undefined;
}

/** One request as the three pieces a GraphQL transport can carry. */
function scanParts(
  query: unknown,
  operationName: unknown,
  extensions: unknown,
): NetworkGraphqlInfo | undefined {
  const wanted = validName(operationName);
  if (typeof query === 'string') {
    const operations = parseOperations(query);
    const chosen =
      (wanted !== undefined &&
        operations.find((operation) => operation.name === wanted)) ||
      operations[0];
    if (chosen === undefined) {
      return undefined;
    }
    const name = chosen.name ?? wanted;
    return {
      type: chosen.type,
      ...(name !== undefined && { name: cleanName(name, MAX_NAME_CHARS) }),
      ...(chosen.field !== undefined && {
        field: cleanName(chosen.field, MAX_NAME_CHARS),
      }),
      count: 1,
    };
  }
  if (query === undefined && persistedHash(extensions) !== undefined) {
    return {
      ...(wanted !== undefined && { name: cleanName(wanted, MAX_NAME_CHARS) }),
      count: 1,
      persisted: true,
    };
  }
  return undefined;
}

function scanPayload(body: unknown): NetworkGraphqlInfo | undefined {
  if (Array.isArray(body)) {
    if (body.length === 0) {
      return undefined;
    }
    let first: NetworkGraphqlInfo | undefined;
    for (const item of body.slice(0, MAX_BATCH_SCANNED)) {
      const info = isRecord(item)
        ? scanParts(item.query, item.operationName, item.extensions)
        : undefined;
      if (info === undefined) {
        return undefined;
      }
      first ??= info;
    }
    return first && { ...first, count: body.length };
  }
  return isRecord(body)
    ? scanParts(body.query, body.operationName, body.extensions)
    : undefined;
}

function decodeParam(value: string): string | undefined {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return undefined;
  }
}

interface UrlParts {
  query?: string;
  operationName?: string;
  extensions?: unknown;
}

function urlParts(url: string): UrlParts {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) {
    return {};
  }
  const hash = url.indexOf('#', queryStart);
  const params = url.slice(queryStart + 1, hash === -1 ? undefined : hash);
  const parts: UrlParts = {};
  for (const pair of params.split('&')) {
    const eq = pair.indexOf('=');
    if (eq === -1) {
      continue;
    }
    const key = pair.slice(0, eq);
    if (key !== 'query' && key !== 'operationName' && key !== 'extensions') {
      continue;
    }
    const value = decodeParam(pair.slice(eq + 1));
    if (value === undefined) {
      continue;
    }
    if (key === 'extensions') {
      try {
        parts.extensions = JSON.parse(value);
      } catch {
        parts.extensions = undefined;
      }
    } else {
      parts[key] = value;
    }
  }
  return parts;
}

function scanUrl(url: string): NetworkGraphqlInfo | undefined {
  const { query, operationName, extensions } = urlParts(url);
  return scanParts(query, operationName, extensions);
}

function scanUpload(body: string): NetworkGraphqlInfo | undefined {
  const found: { operations?: string; map: boolean } = { map: false };
  const form = mapMultipart(body, (part) => {
    if (part.name === 'operations' && !part.isFile) {
      found.operations = part.value;
    } else if (part.name === 'map') {
      found.map = true;
    }
    return part.value;
  });
  if (form === null || found.operations === undefined || !found.map) {
    return undefined;
  }
  try {
    const info = scanPayload(JSON.parse(found.operations));
    return info && { ...info, upload: true };
  } catch {
    return undefined;
  }
}

/**
 * Recognise a GraphQL operation from what the request carried. Strict on
 * purpose: a JSON body with a `query` field that is not a GraphQL document
 * (a search API) is not an operation.
 */
export function scanOperation(
  entry: Pick<NetworkLogEntry, 'method' | 'url' | 'requestBody'>,
): NetworkGraphqlInfo | undefined {
  const method = entry.method.toUpperCase();
  if (method === 'GET') {
    return scanUrl(entry.url);
  }
  if (method !== 'POST') {
    return undefined;
  }
  const body = entry.requestBody;
  return typeof body === 'string' ? scanUpload(body) : scanPayload(body);
}

const CODE_PATTERN = /^[A-Za-z0-9_.:-]+$/;
const NAME_PATTERN = /^[_A-Za-z][_0-9A-Za-z]*$/;

/** Saved sessions keep only what looks like an identifier, never prose. */
export const isGraphqlName = (value: string): boolean =>
  value.length <= MAX_NAME_CHARS && NAME_PATTERN.test(value);

export const isGraphqlCode = (value: string): boolean =>
  value.length <= MAX_CODE_CHARS && CODE_PATTERN.test(value);

function errorCodeOf(error: Record<string, unknown>): string | undefined {
  const code = isRecord(error.extensions) ? error.extensions.code : undefined;
  return typeof code === 'string' && isGraphqlCode(code) ? code : undefined;
}

/** The server asks for the query text; the client resends, nothing failed. */
function isPersistedMiss(error: Record<string, unknown>): boolean {
  const code = errorCodeOf(error);
  return (
    error.message === 'PersistedQueryNotFound' ||
    error.message === 'PersistedQueryNotSupported' ||
    code === 'PERSISTED_QUERY_NOT_FOUND' ||
    code === 'PERSISTED_QUERY_NOT_SUPPORTED'
  );
}

/** Errors of one response, except the miss that makes the client resend. */
function countErrors(result: unknown): { count: number; code?: string } {
  if (!isRecord(result) || !Array.isArray(result.errors)) {
    return { count: 0 };
  }
  const errors = result.errors.filter(isRecord);
  const misses = errors.filter(isPersistedMiss);
  if (errors.length === 0 || misses.length === errors.length) {
    return { count: 0 };
  }
  const first = errors.find((error) => !misses.includes(error));
  return {
    count: errors.length - misses.length,
    code: first && errorCodeOf(first),
  };
}

/**
 * Merge what the response says into the request's info. The count is taken
 * from the body, never incremented: the body may be delivered twice.
 */
export function annotate(
  info: NetworkGraphqlInfo | undefined,
  responseBody: unknown,
): NetworkGraphqlInfo | undefined {
  if (
    info === undefined ||
    responseBody === undefined ||
    responseBody === null
  ) {
    return info;
  }
  if (typeof responseBody !== 'object') {
    return info;
  }
  const results = Array.isArray(responseBody) ? responseBody : [responseBody];
  let errors = 0;
  let code: string | undefined;
  for (const result of results) {
    const found = countErrors(result);
    errors += found.count;
    code ??= found.code;
  }
  const { errors: _errors, errorCode: _errorCode, ...rest } = info;
  return {
    ...rest,
    ...(errors > 0 && { errors }),
    ...(code !== undefined && { errorCode: cleanName(code, MAX_CODE_CHARS) }),
  };
}

/** `query GetCart`, `mutation Save +2`, `persisted GetCart`. */
export function operationLabel(info: NetworkGraphqlInfo): string {
  const subject = info.name ?? info.field;
  let label: string;
  if (info.persisted) {
    label = subject === undefined ? 'persisted query' : `persisted ${subject}`;
  } else if (info.type !== undefined && subject !== undefined) {
    label = `${info.type} ${subject}`;
  } else {
    label = subject ?? info.type ?? 'GraphQL';
  }
  return info.count > 1 ? `${label} +${info.count - 1}` : label;
}

const MAX_MESSAGE_CHARS = 200;
const MAX_MESSAGE_INPUT = 2_000;

function firstErrorMessage(responseBody: unknown): string | undefined {
  const results = Array.isArray(responseBody) ? responseBody : [responseBody];
  for (const result of results) {
    if (!isRecord(result) || !Array.isArray(result.errors)) {
      continue;
    }
    for (const error of result.errors) {
      if (
        isRecord(error) &&
        typeof error.message === 'string' &&
        !isPersistedMiss(error)
      ) {
        // Cut after redaction: half a token no longer looks like one.
        return redactText(error.message.slice(0, MAX_MESSAGE_INPUT)).slice(
          0,
          MAX_MESSAGE_CHARS,
        );
      }
    }
  }
  return undefined;
}

/**
 * What the detail view shows beyond the stored info. The hash and the error
 * text are read from the bodies at render time and are not stored.
 */
export function graphqlDetails(
  entry: Pick<
    NetworkLogEntry,
    'method' | 'url' | 'requestBody' | 'responseBody'
  >,
  info: NetworkGraphqlInfo,
): { hash?: string; message?: string } {
  let hash: string | undefined;
  if (info.persisted) {
    const first = Array.isArray(entry.requestBody)
      ? entry.requestBody[0]
      : entry.requestBody;
    const extensions =
      entry.method.toUpperCase() === 'GET'
        ? urlParts(entry.url).extensions
        : isRecord(first)
          ? first.extensions
          : undefined;
    hash = persistedHash(extensions)?.slice(0, 8);
  }
  const message =
    info.errors === undefined
      ? undefined
      : firstErrorMessage(entry.responseBody);
  return { hash, message };
}

/** The URL without its query and fragment: `variables=` and `query=` stay out. */
export function endpointOf(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}
