import { NETWORK_ENTRY_ID_KEY } from './eventData';
import type {
  ConsoleLevel,
  ConsoleLogEntry,
  NetworkGraphqlInfo,
  NetworkLogEntry,
  PerformanceSample,
  PushLogEntry,
  SocketLogEntry,
  TimelineEvent,
  TimelineEventType,
  TimelineSeverity,
} from './types';
import {
  endpointOf,
  isGraphqlCode,
  isGraphqlName,
} from '../modules/network/graphql';
import {
  isSecretKey,
  redactText,
  scrubPersistedUrl,
} from '../modules/network/redact';
import { toPushAppState, toPushEvent } from '../modules/push';
import { cleanText, savedDataKeys } from '../modules/push/redact';
import { scrubReason } from '../modules/websocket/frameText';

export type TrackKey =
  'timeline' | 'performance' | 'network' | 'logs' | 'pushes' | 'sockets';

/** The entries of every track, in insertion order. */
export type TrackData = {
  timeline: TimelineEvent[];
  performance: PerformanceSample[];
  network: NetworkLogEntry[];
  logs: ConsoleLogEntry[];
  pushes: PushLogEntry[];
  sockets: SocketLogEntry[];
};

export interface TrackSpec<T> {
  key: TrackKey;
  /** Top-level array in the saved session. */
  field: 'events' | 'performance' | 'network' | 'logs' | 'pushes' | 'sockets';
  /** Start of the entry, epoch ms. */
  time(entry: T): number;
  /** When the entry joins the record, epoch ms: its end for a span. */
  end(entry: T): number;
  /** Newest entries kept. */
  cap: number;
  /** An entry whose JSON is longer is shrunk, then dropped. */
  maxEntryChars: number;
  /** Share of the space left after the fixed slices. */
  weight: number;
  /** Validate and scrub one entry; `null` drops it. Idempotent. */
  sanitize(raw: unknown): T | null;
  shrink?(entry: T): T;
}

export interface Track<T> extends TrackSpec<T> {
  /** The entry as JSON within `maxEntryChars`, or `null` to drop it. */
  encode(raw: unknown): string | null;
}

interface EncoderSpec<T> {
  maxEntryChars: number;
  sanitize(raw: unknown): T | null;
  shrink?(entry: T): T;
}

/**
 * One entry as JSON within `maxEntryChars` (shrunk once if it helps), or
 * `null`. The result is remembered per entry object: buffers replace an entry
 * on update and never mutate it, so a checkpoint every 30 s re-scrubs only
 * what is new. A throwing `sanitize` is not remembered.
 */
export function entryEncoder<T>(
  spec: EncoderSpec<T>,
): (raw: unknown) => string | null {
  const cache = new WeakMap<object, string | null>();
  return (raw) => {
    const cacheable = typeof raw === 'object' && raw !== null;
    if (cacheable && cache.has(raw)) {
      return cache.get(raw) ?? null;
    }
    const entry = spec.sanitize(raw);
    let text: string | null = null;
    if (entry !== null) {
      let json = JSON.stringify(entry);
      if (json.length > spec.maxEntryChars && spec.shrink) {
        json = JSON.stringify(spec.shrink(entry));
      }
      text = json.length > spec.maxEntryChars ? null : json;
    }
    if (cacheable) {
      cache.set(raw, text);
    }
    return text;
  };
}

function defineTrack<T>(spec: TrackSpec<T>): Track<T> {
  return { ...spec, encode: entryEncoder(spec) };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

const MAX_TEXT_INPUT = 2000;
const MAX_DATA_KEYS = 20;
const MAX_DATA_STRING = 512;
const SHRUNK_LABEL = 512;
const MAX_URL_CHARS = 512;
const MAX_GRAPHQL_COUNT = 100_000;

const EVENT_TYPES: ReadonlySet<string> = new Set<TimelineEventType>([
  'lifecycle',
  'action',
  'navigation',
  'render',
  'network',
  'fps',
  'memory',
  'error',
  'interaction',
]);
const SEVERITIES: ReadonlySet<string> = new Set<TimelineSeverity>([
  'info',
  'warn',
  'error',
]);

function isEventType(value: string): value is TimelineEventType {
  return EVENT_TYPES.has(value);
}

function isSeverity(value: string): value is TimelineSeverity {
  return SEVERITIES.has(value);
}

/** A network label is `METHOD /path`; the path can carry an opaque token. */
function scrubLabel(type: TimelineEventType, label: string): string {
  const text = label.slice(0, MAX_TEXT_INPUT);
  const space = text.indexOf(' ');
  const labelled =
    type === 'network' && space > 0
      ? `${text.slice(0, space + 1)}${scrubPersistedUrl(text.slice(space + 1))}`
      : text;
  return redactText(labelled);
}

/**
 * Key-based redaction cannot classify the values of an arbitrary payload, so
 * only a few scalars are kept and an action keeps nothing.
 */
function scrubData(
  type: TimelineEventType,
  raw: unknown,
): Record<string, unknown> | undefined {
  if (type === 'action' || !isRecord(raw)) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  if (type === 'error') {
    if (typeof raw.fatal === 'boolean') {
      out.fatal = raw.fatal;
    }
    if (typeof raw.source === 'string') {
      out.source = raw.source.slice(0, 64);
    }
  } else {
    let kept = 0;
    for (const [key, value] of Object.entries(raw)) {
      if (kept >= MAX_DATA_KEYS) {
        break;
      }
      if (key.length > 64 || isSecretKey(key)) {
        continue;
      }
      if (typeof value === 'string') {
        const text = value.slice(0, MAX_DATA_STRING);
        out[key] =
          type === 'network' && key === 'url'
            ? scrubPersistedUrl(text)
            : redactText(text);
      } else if (typeof value === 'boolean' || isFiniteNumber(value)) {
        out[key] = value;
      } else {
        continue;
      }
      kept++;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeEvent(raw: unknown): TimelineEvent | null {
  if (!isRecord(raw)) {
    return null;
  }
  const { id, type, label, timestamp, sinceStartMs, severity } = raw;
  if (
    typeof id !== 'string' ||
    typeof type !== 'string' ||
    !isEventType(type) ||
    typeof label !== 'string' ||
    !isFiniteNumber(timestamp) ||
    !isFiniteNumber(sinceStartMs) ||
    typeof severity !== 'string' ||
    !isSeverity(severity)
  ) {
    return null;
  }
  const event: TimelineEvent = {
    id: id.slice(0, 64),
    type,
    label: scrubLabel(type, label),
    timestamp,
    sinceStartMs,
    severity,
  };
  if (typeof raw.screen === 'string') {
    event.screen = redactText(raw.screen.slice(0, 128));
  }
  if (isFiniteNumber(raw.durationMs)) {
    event.durationMs = raw.durationMs;
  }
  const data = scrubData(type, raw.data);
  if (data) {
    event.data = data;
  }
  return event;
}

function shrinkEvent(event: TimelineEvent): TimelineEvent {
  // The id is short, and without it a long request loses its link.
  const entryId = event.data?.[NETWORK_ENTRY_ID_KEY];
  return {
    ...event,
    label: event.label.slice(0, SHRUNK_LABEL),
    screen: event.screen?.slice(0, 128),
    data: {
      truncated: true,
      ...(typeof entryId === 'string' && { [NETWORK_ENTRY_ID_KEY]: entryId }),
    },
  };
}

const OPTIONAL_SAMPLE_NUMBERS = [
  'jsHeapUsedMb',
  'jsHeapTotalMb',
  'usedMemoryMb',
  'cpuPercent',
] as const;

function sanitizePerformance(raw: unknown): PerformanceSample | null {
  if (
    !isRecord(raw) ||
    !isFiniteNumber(raw.timestamp) ||
    !isFiniteNumber(raw.jsFps) ||
    !isFiniteNumber(raw.uiFps) ||
    !isFiniteNumber(raw.jankyFrames) ||
    !isFiniteNumber(raw.longestFrameMs)
  ) {
    return null;
  }
  const sample: PerformanceSample = {
    timestamp: raw.timestamp,
    jsFps: raw.jsFps,
    uiFps: raw.uiFps,
    jankyFrames: raw.jankyFrames,
    longestFrameMs: raw.longestFrameMs,
  };
  for (const field of OPTIONAL_SAMPLE_NUMBERS) {
    const value = raw[field];
    if (isFiniteNumber(value)) {
      sample[field] = value;
    }
  }
  if (typeof raw.screen === 'string') {
    sample.screen = redactText(raw.screen.slice(0, 128));
  }
  return sample;
}

function isGraphqlType(value: unknown): value is NetworkGraphqlInfo['type'] {
  return value === 'query' || value === 'mutation' || value === 'subscription';
}

function graphqlText(
  value: unknown,
  accepts: (text: string) => boolean,
): string | undefined {
  return typeof value === 'string' && accepts(value) ? value : undefined;
}

/** Names and counts only: no query text, variables, hash or error message. */
export function sanitizeGraphqlInfo(raw: unknown): NetworkGraphqlInfo | null {
  if (!isRecord(raw) || !isFiniteNumber(raw.count) || raw.count < 1) {
    return null;
  }
  const info: NetworkGraphqlInfo = {
    count: Math.min(Math.trunc(raw.count), MAX_GRAPHQL_COUNT),
  };
  if (isGraphqlType(raw.type)) {
    info.type = raw.type;
  }
  const name = graphqlText(raw.name, isGraphqlName);
  if (name !== undefined) {
    info.name = name;
  }
  const field = graphqlText(raw.field, isGraphqlName);
  if (field !== undefined) {
    info.field = field;
  }
  if (raw.persisted === true) {
    info.persisted = true;
  }
  if (raw.upload === true) {
    info.upload = true;
  }
  if (isFiniteNumber(raw.errors) && raw.errors >= 1) {
    info.errors = Math.min(Math.trunc(raw.errors), MAX_GRAPHQL_COUNT);
  }
  const errorCode = graphqlText(raw.errorCode, isGraphqlCode);
  if (errorCode !== undefined) {
    info.errorCode = errorCode;
  }
  return info;
}

/** Allowlist: bodies and headers are never written to disk. */
function sanitizeNetwork(raw: unknown): NetworkLogEntry | null {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    typeof raw.method !== 'string' ||
    typeof raw.url !== 'string' ||
    !isFiniteNumber(raw.startedAt)
  ) {
    return null;
  }
  const entry: NetworkLogEntry = {
    id: raw.id.slice(0, 64),
    method: raw.method.slice(0, 16),
    url: scrubPersistedUrl(raw.url.slice(0, MAX_URL_CHARS)).slice(
      0,
      MAX_URL_CHARS,
    ),
    startedAt: raw.startedAt,
  };
  if (isFiniteNumber(raw.status)) {
    entry.status = raw.status;
  }
  if (isFiniteNumber(raw.durationMs)) {
    entry.durationMs = raw.durationMs;
  }
  const graphql = sanitizeGraphqlInfo(raw.graphql);
  if (graphql) {
    entry.graphql = graphql;
    entry.url = endpointOf(entry.url);
  }
  return entry;
}

const LOG_LEVELS: ReadonlySet<string> = new Set<ConsoleLevel>([
  'log',
  'info',
  'debug',
  'warn',
  'error',
]);
const MAX_LOG_MESSAGE = 300;

function isLogLevel(value: string): value is ConsoleLevel {
  return LOG_LEVELS.has(value);
}

/**
 * Free text cannot be classified by key, so only warn and error keep their
 * message (the same lines already reach the saved timeline); the other levels
 * keep who and when.
 */
function sanitizeLog(raw: unknown): ConsoleLogEntry | null {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    typeof raw.level !== 'string' ||
    !isLogLevel(raw.level) ||
    !isFiniteNumber(raw.seq) ||
    !isFiniteNumber(raw.timestamp)
  ) {
    return null;
  }
  const keepsText = raw.level === 'warn' || raw.level === 'error';
  const entry: ConsoleLogEntry = {
    id: raw.id.slice(0, 64),
    seq: raw.seq,
    timestamp: raw.timestamp,
    level: raw.level,
    message:
      keepsText && typeof raw.message === 'string'
        ? redactText(raw.message.slice(0, MAX_TEXT_INPUT)).slice(
            0,
            MAX_LOG_MESSAGE,
          )
        : '',
  };
  if (typeof raw.screen === 'string') {
    entry.screen = redactText(raw.screen.slice(0, 128));
  }
  if (isFiniteNumber(raw.skipped)) {
    entry.skipped = raw.skipped;
  }
  return entry;
}

function shrinkNetwork(entry: NetworkLogEntry): NetworkLogEntry {
  const { graphql: _graphql, ...rest } = entry;
  return rest;
}

const MAX_PUSH_SOURCE = 60;
/** The largest time a `Date` can hold. */
const MAX_DATE_MS = 8.64e15;

function toCount(value: unknown): number {
  return isFiniteNumber(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * An allowlist: title, body, data values and the message id are never written
 * to disk, only what shows that a notification came and how big it was.
 */
function sanitizePush(raw: unknown): PushLogEntry | null {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    !isFiniteNumber(raw.seq) ||
    !isFiniteNumber(raw.timestamp)
  ) {
    return null;
  }
  const event = toPushEvent(raw.event);
  if (!event) {
    return null;
  }
  const entry: PushLogEntry = {
    id: raw.id.slice(0, 64),
    seq: raw.seq,
    timestamp: raw.timestamp,
    event,
    dataKeys: savedDataKeys(raw.dataKeys),
    dataKeyCount: toCount(raw.dataKeyCount),
    payloadChars: toCount(raw.payloadChars),
    truncated: raw.truncated === true,
  };
  const appState = toPushAppState(raw.appState);
  if (appState) {
    entry.appState = appState;
  }
  const source = cleanText(raw.source, MAX_PUSH_SOURCE).text;
  if (source) {
    entry.source = source;
  }
  if (typeof raw.screen === 'string') {
    entry.screen = redactText(raw.screen.slice(0, 128));
  }
  if (isFiniteNumber(raw.sentAt) && Math.abs(raw.sentAt) <= MAX_DATE_MS) {
    entry.sentAt = raw.sentAt;
  }
  return entry;
}

const MAX_SOCKET_URL = 300;
const MAX_SOCKET_REASON = 120;

function isSocketState(value: unknown): value is SocketLogEntry['state'] {
  return value === 'open' || value === 'closed' || value === 'error';
}

/** Metadata only: frames and their previews are never written to disk. */
function sanitizeSocket(raw: unknown): SocketLogEntry | null {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    !isFiniteNumber(raw.seq) ||
    typeof raw.url !== 'string' ||
    !isSocketState(raw.state) ||
    !isFiniteNumber(raw.firstSeenAt) ||
    !isFiniteNumber(raw.sentCount) ||
    !isFiniteNumber(raw.receivedCount) ||
    !isFiniteNumber(raw.sentBytes) ||
    !isFiniteNumber(raw.receivedBytes)
  ) {
    return null;
  }
  const url = scrubPersistedUrl(raw.url.slice(0, MAX_URL_CHARS));
  const entry: SocketLogEntry = {
    id: raw.id.slice(0, 64),
    seq: raw.seq,
    url: (url.split(/[?#]/)[0] ?? '').slice(0, MAX_SOCKET_URL),
    state: raw.state,
    firstSeenAt: raw.firstSeenAt,
    sentCount: raw.sentCount,
    receivedCount: raw.receivedCount,
    sentBytes: raw.sentBytes,
    receivedBytes: raw.receivedBytes,
    dropped: raw.sentCount + raw.receivedCount,
    frames: [],
  };
  if (isFiniteNumber(raw.openedAt)) {
    entry.openedAt = raw.openedAt;
  }
  if (isFiniteNumber(raw.closedAt)) {
    entry.closedAt = raw.closedAt;
  }
  if (isFiniteNumber(raw.closeCode)) {
    entry.closeCode = raw.closeCode;
  }
  if (typeof raw.closeReason === 'string') {
    entry.closeReason = scrubReason(raw.closeReason).slice(
      0,
      MAX_SOCKET_REASON,
    );
  }
  return entry;
}

/** Escaping can multiply a URL or reason made of quotes or control characters. */
function shrinkSocket(entry: SocketLogEntry): SocketLogEntry {
  return { ...entry, url: entry.url.slice(0, 100), closeReason: undefined };
}

const timeline = defineTrack<TimelineEvent>({
  key: 'timeline',
  field: 'events',
  time: (event) => event.timestamp,
  end: (event) => event.timestamp,
  cap: 500,
  maxEntryChars: 2048,
  weight: 3,
  sanitize: sanitizeEvent,
  shrink: shrinkEvent,
});

const performance = defineTrack<PerformanceSample>({
  key: 'performance',
  field: 'performance',
  time: (sample) => sample.timestamp,
  end: (sample) => sample.timestamp,
  cap: 500,
  maxEntryChars: 320,
  weight: 1,
  sanitize: sanitizePerformance,
});

const network = defineTrack<NetworkLogEntry>({
  key: 'network',
  field: 'network',
  time: (entry) => entry.startedAt,
  end: (entry) => entry.startedAt + Math.max(0, entry.durationMs ?? 0),
  cap: 500,
  maxEntryChars: 1088,
  weight: 2,
  sanitize: sanitizeNetwork,
  shrink: shrinkNetwork,
});

const logs = defineTrack<ConsoleLogEntry>({
  key: 'logs',
  field: 'logs',
  time: (entry) => entry.timestamp,
  end: (entry) => entry.timestamp,
  cap: 200,
  // Escaping can double a message made of quotes or backslashes.
  maxEntryChars: 1024,
  weight: 1,
  sanitize: sanitizeLog,
});

const pushes = defineTrack<PushLogEntry>({
  key: 'pushes',
  field: 'pushes',
  time: (entry) => entry.timestamp,
  end: (entry) => entry.timestamp,
  cap: 50,
  maxEntryChars: 768,
  weight: 1,
  sanitize: sanitizePush,
  shrink: (entry) => ({ ...entry, dataKeys: [] }),
});

const socketStart = (entry: SocketLogEntry): number =>
  entry.openedAt ?? entry.firstSeenAt;

const sockets = defineTrack<SocketLogEntry>({
  key: 'sockets',
  field: 'sockets',
  time: socketStart,
  // A connection is on record from its start; `socketsAsOf` undoes the rest.
  end: socketStart,
  cap: 20,
  maxEntryChars: 1024,
  weight: 1,
  sanitize: sanitizeSocket,
  shrink: shrinkSocket,
});

/**
 * Every buffer that is saved and replayed. A new buffer is one row here and
 * one optional top-level array in the saved session. The screen profiles,
 * startup marks and device snapshot are fixed-budget slices of the saved
 * session, not tracks.
 */
export const TRACKS = { timeline, performance, network, logs, pushes, sockets };

/** The same rows as a list, for code that treats every track alike. */
export const TRACK_LIST: ReadonlyArray<Track<unknown>> = [
  timeline,
  performance,
  network,
  logs,
  pushes,
  sockets,
];
