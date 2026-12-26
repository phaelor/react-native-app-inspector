import type {
  ConsoleLogEntry,
  DeviceInfoSnapshot,
  NetworkLogEntry,
  PerformanceSample,
  PushLogEntry,
  ScreenProblem,
  ScreenProfile,
  SocketLogEntry,
  StartupMark,
  StartupTimings,
  TimelineEvent,
} from '../../core/types';
import {
  TRACKS,
  TRACK_LIST,
  entryEncoder,
  isFiniteNumber,
  isRecord,
  type Track,
} from '../../core/tracks';
import { redactText, scrubPersistedUrl } from '../network/redact';

export const SESSION_VERSION = 2;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Upper bound for one saved value; far below any storage backend's limit. */
export const MAX_SAVED_CHARS = 512_000;

export type PersistReason =
  'background' | 'checkpoint' | 'fatal' | 'stop' | 'manual' | 'unknown';

const REASONS: ReadonlySet<string> = new Set<PersistReason>([
  'background',
  'checkpoint',
  'fatal',
  'stop',
  'manual',
  'unknown',
]);

function isReason(value: unknown): value is PersistReason {
  return typeof value === 'string' && REASONS.has(value);
}

/**
 * A persisted session. A 0.3.x save has only the first four fields; a version
 * 2 save adds the rest. Network entries hold method, URL, status and timing
 * only: bodies and headers are never saved. Socket rows are connection
 * metadata: frames are never saved.
 */
export interface PersistedSession {
  savedAt: number;
  session: string;
  startedAt: number;
  events: unknown[];
  version?: number;
  reason?: PersistReason;
  performance?: PerformanceSample[];
  network?: NetworkLogEntry[];
  logs?: ConsoleLogEntry[];
  pushes?: PushLogEntry[];
  sockets?: SocketLogEntry[];
  screens?: ScreenProfile[];
  device?: DeviceInfoSnapshot;
  startup?: StartupTimings;
}

/**
 * A loaded session with every element validated. A slice that is `undefined`
 * was not in the save (a 0.3.x save has only events), which differs from a
 * slice that was saved empty.
 */
export interface ParsedSession {
  version: number;
  reason: PersistReason;
  savedAt: number;
  session: string;
  startedAt: number;
  events: TimelineEvent[];
  performance?: PerformanceSample[];
  network?: NetworkLogEntry[];
  logs?: ConsoleLogEntry[];
  pushes?: PushLogEntry[];
  sockets?: SocketLogEntry[];
  screens?: ScreenProfile[];
  device?: DeviceInfoSnapshot;
  startup?: StartupTimings;
}

/** What the controller hands over to be saved; absent slices are not written. */
export interface SessionInput {
  session: string;
  startedAt: number;
  events: readonly TimelineEvent[];
  performance?: readonly PerformanceSample[];
  network?: readonly NetworkLogEntry[];
  logs?: readonly ConsoleLogEntry[];
  pushes?: readonly PushLogEntry[];
  sockets?: readonly SocketLogEntry[];
  screens?: readonly ScreenProfile[];
  startup?: StartupTimings;
  device?: DeviceInfoSnapshot | null;
}

export function isEmptySession(input: SessionInput): boolean {
  return (
    input.events.length === 0 &&
    !input.performance?.length &&
    !input.network?.length &&
    !input.logs?.length &&
    !input.pushes?.length &&
    !input.sockets?.length
  );
}

const SCREENS_CAP = 50;
const SCREEN_MAX_CHARS = 1536;
const MARKS_CAP = 50;
const MARK_MAX_CHARS = 160;
const DEVICE_MAX_CHARS = 1024;
const MAX_PROBLEMS = 20;
const SHRUNK_PROBLEMS = 3;
const SHRUNK_PROBLEM_LABEL = 160;
// Room for the version, timestamps, reason, session id and the array brackets.
const ENVELOPE_SLACK = 512;

function text(value: unknown, max: number): string | undefined {
  return typeof value === 'string'
    ? redactText(value.slice(0, max))
    : undefined;
}

function num(value: unknown): number {
  return isFiniteNumber(value) ? value : 0;
}

function optionalNum(value: unknown): number | undefined {
  return isFiniteNumber(value) ? value : undefined;
}

const PROBLEM_KINDS: ReadonlySet<string> = new Set<ScreenProblem['kind']>([
  'load',
  'fps',
  'render',
  'memory',
  'network',
  'interaction',
]);

function isProblemKind(value: string): value is ScreenProblem['kind'] {
  return PROBLEM_KINDS.has(value);
}

function sanitizeProblem(raw: unknown): ScreenProblem | null {
  if (
    !isRecord(raw) ||
    typeof raw.kind !== 'string' ||
    !isProblemKind(raw.kind) ||
    (raw.severity !== 'warn' && raw.severity !== 'error')
  ) {
    return null;
  }
  const label = text(raw.label, 300);
  if (label === undefined) {
    return null;
  }
  return { kind: raw.kind, severity: raw.severity, label };
}

function sanitizeScreen(raw: unknown): ScreenProfile | null {
  if (
    !isRecord(raw) ||
    typeof raw.screen !== 'string' ||
    !isFiniteNumber(raw.visits) ||
    !isFiniteNumber(raw.score)
  ) {
    return null;
  }
  const render = isRecord(raw.render) ? raw.render : {};
  const fps = isRecord(raw.fps) ? raw.fps : {};
  const memory = isRecord(raw.memory) ? raw.memory : {};
  const network = isRecord(raw.network) ? raw.network : {};
  const interactions = isRecord(raw.interactions) ? raw.interactions : {};
  const problems = Array.isArray(raw.problems)
    ? raw.problems
        .slice(0, MAX_PROBLEMS)
        .map(sanitizeProblem)
        .filter((p): p is ScreenProblem => p !== null)
    : [];
  const worstUrl =
    typeof network.worstUrl === 'string'
      ? scrubPersistedUrl(network.worstUrl.slice(0, 512)).slice(0, 512)
      : undefined;
  return {
    screen: redactText(raw.screen.slice(0, 128)),
    visits: raw.visits,
    score: raw.score,
    loadTimeMs: optionalNum(raw.loadTimeMs),
    firstRenderMs: optionalNum(raw.firstRenderMs),
    render: {
      commits: num(render.commits),
      avgMs: num(render.avgMs),
      slowRenders: num(render.slowRenders),
      worstMs: num(render.worstMs),
      worstId: text(render.worstId, 128),
    },
    fps: {
      average: num(fps.average),
      drops: num(fps.drops),
      jank: num(fps.jank),
      frozen: num(fps.frozen),
    },
    memory: {
      startMb: optionalNum(memory.startMb),
      peakMb: optionalNum(memory.peakMb),
      increaseMb: optionalNum(memory.increaseMb),
    },
    network: {
      requests: num(network.requests),
      slowRequests: num(network.slowRequests),
      worstMs: num(network.worstMs),
      worstUrl,
    },
    interactions: {
      count: num(interactions.count),
      slowCount: num(interactions.slowCount),
      worstMs: num(interactions.worstMs),
      worstLabel: text(interactions.worstLabel, 128),
    },
    problems,
  };
}

function sanitizeMark(raw: unknown): StartupMark | null {
  if (
    !isRecord(raw) ||
    typeof raw.name !== 'string' ||
    !isFiniteNumber(raw.at) ||
    !isFiniteNumber(raw.sinceStartMs)
  ) {
    return null;
  }
  return {
    name: redactText(raw.name.slice(0, 80)),
    at: raw.at,
    sinceStartMs: raw.sinceStartMs,
  };
}

function sanitizeStartup(raw: unknown): StartupTimings | null {
  if (!isRecord(raw)) {
    return null;
  }
  const marks = Array.isArray(raw.marks)
    ? raw.marks
        .slice(-MARKS_CAP)
        .map(sanitizeMark)
        .filter((mark): mark is StartupMark => mark !== null)
    : [];
  return {
    startedAt: optionalNum(raw.startedAt),
    timeToInteractiveMs: optionalNum(raw.timeToInteractiveMs),
    marks,
  };
}

function sanitizeDevice(raw: unknown): DeviceInfoSnapshot | null {
  if (!isRecord(raw) || typeof raw.isEmulator !== 'boolean') {
    return null;
  }
  const { os, osVersion, appVersion, buildNumber, deviceModel } = raw;
  if (
    typeof os !== 'string' ||
    typeof osVersion !== 'string' ||
    typeof appVersion !== 'string' ||
    typeof buildNumber !== 'string' ||
    typeof deviceModel !== 'string'
  ) {
    return null;
  }
  return {
    os: os.slice(0, 64),
    osVersion: osVersion.slice(0, 64),
    appVersion: appVersion.slice(0, 64),
    buildNumber: buildNumber.slice(0, 64),
    deviceModel: deviceModel.slice(0, 128),
    isEmulator: raw.isEmulator,
  };
}

function shrinkScreen(screen: ScreenProfile): ScreenProfile {
  return {
    ...screen,
    render: { ...screen.render, worstId: screen.render.worstId?.slice(0, 128) },
    network: {
      ...screen.network,
      worstUrl: screen.network.worstUrl?.slice(0, 128),
    },
    interactions: {
      ...screen.interactions,
      worstLabel: screen.interactions.worstLabel?.slice(0, 128),
    },
    problems: screen.problems.slice(0, SHRUNK_PROBLEMS).map((problem) => ({
      ...problem,
      label: problem.label.slice(0, SHRUNK_PROBLEM_LABEL),
    })),
  };
}

const encodeScreen = entryEncoder({
  sanitize: sanitizeScreen,
  maxEntryChars: SCREEN_MAX_CHARS,
  shrink: shrinkScreen,
});
const encodeMark = entryEncoder({
  sanitize: sanitizeMark,
  maxEntryChars: MARK_MAX_CHARS,
});

/**
 * Entries that fail validation or serialisation are dropped one by one, so a
 * single bad entry (a BigInt, a throwing getter) never blocks the save.
 */
function encodeEntries(
  entries: readonly unknown[],
  cap: number,
  keep: 'first' | 'last',
  encode: (raw: unknown) => string | null,
): string[] {
  const out: string[] = [];
  for (const raw of keep === 'first'
    ? entries.slice(0, cap)
    : entries.slice(-cap)) {
    try {
      const piece = encode(raw);
      if (piece !== null) {
        out.push(piece);
      }
    } catch {
      /* skip this entry only */
    }
  }
  return out;
}

function size(pieces: readonly string[]): number {
  let total = 0;
  for (const piece of pieces) {
    total += piece.length + 1;
  }
  return total;
}

/**
 * Split `budget` by weight; a slice that needs less than its share returns the
 * rest to the others. Returns the allowance per slice, in input order.
 */
function allocate(
  needs: readonly number[],
  weights: readonly number[],
  budget: number,
): number[] {
  const order = needs
    .map((_need, index) => index)
    .sort(
      (a, b) =>
        (needs[a] ?? 0) / (weights[a] ?? 1) -
        (needs[b] ?? 0) / (weights[b] ?? 1),
    );
  const allowance: number[] = needs.map(() => 0);
  let remaining = budget;
  let remainingWeight = weights.reduce((sum, weight) => sum + weight, 0);
  for (const index of order) {
    const weight = weights[index] ?? 1;
    const share = (remaining * weight) / remainingWeight;
    const given = Math.min(needs[index] ?? 0, Math.floor(share));
    allowance[index] = given;
    remaining -= given;
    remainingWeight -= weight;
  }
  return allowance;
}

/** The newest pieces that fit in `allowance`. */
function newest(pieces: readonly string[], allowance: number): string[] {
  let used = 0;
  let from = pieces.length;
  while (from > 0) {
    const length = (pieces[from - 1]?.length ?? 0) + 1;
    if (used + length > allowance) {
      break;
    }
    used += length;
    from--;
  }
  return pieces.slice(from);
}

/**
 * Build the value to store: version 2, at most {@link MAX_SAVED_CHARS}
 * characters, the newest entries kept. The string is assembled from
 * per-entry JSON, so nothing is stringified twice.
 */
export function serializeSession(
  input: SessionInput,
  meta: { savedAt: number; reason: PersistReason },
): string {
  const fixed: string[] = [];
  if (input.device) {
    const device = sanitizeDevice(input.device);
    const piece = device ? JSON.stringify(device) : null;
    if (piece !== null && piece.length <= DEVICE_MAX_CHARS) {
      fixed.push(`"device":${piece}`);
    }
  }
  if (input.screens) {
    // The profiles come worst first, so the cap drops the healthiest.
    const screens = encodeEntries(
      input.screens,
      SCREENS_CAP,
      'first',
      encodeScreen,
    );
    fixed.push(`"screens":[${screens.join(',')}]`);
  }
  if (input.startup) {
    const marks = encodeEntries(
      input.startup.marks,
      MARKS_CAP,
      'last',
      encodeMark,
    );
    const timings = JSON.stringify({
      startedAt: optionalNum(input.startup.startedAt),
      timeToInteractiveMs: optionalNum(input.startup.timeToInteractiveMs),
    }).slice(1, -1);
    fixed.push(
      `"startup":{${timings}${timings ? ',' : ''}"marks":[${marks.join(',')}]}`,
    );
  }

  const rows = TRACK_LIST;
  const encoded = rows.map((row) => {
    const entries = input[row.field];
    return entries ? encodeEntries(entries, row.cap, 'last', row.encode) : null;
  });

  const fixedChars = fixed.reduce((sum, piece) => sum + piece.length + 1, 0);
  const budget = MAX_SAVED_CHARS - ENVELOPE_SLACK - fixedChars;
  const allowances = allocate(
    encoded.map((pieces) => (pieces ? size(pieces) : 0)),
    rows.map((row) => row.weight),
    Math.max(0, budget),
  );

  const parts = [
    `"version":${SESSION_VERSION}`,
    `"savedAt":${num(meta.savedAt)}`,
    `"reason":${JSON.stringify(meta.reason)}`,
    `"session":${JSON.stringify(input.session.slice(0, 128))}`,
    `"startedAt":${num(input.startedAt)}`,
  ];
  rows.forEach((row, index) => {
    const pieces = encoded[index];
    if (pieces) {
      parts.push(
        `"${row.field}":[${newest(pieces, allowances[index] ?? 0).join(',')}]`,
      );
    }
  });
  parts.push(...fixed);
  return `{${parts.join(',')}}`;
}

function parseList<T>(track: Track<T>, raw: unknown): T[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: T[] = [];
  for (const item of raw.slice(-track.cap)) {
    try {
      const entry = track.sanitize(item);
      if (entry !== null) {
        out.push(entry);
      }
    } catch {
      /* skip this entry only */
    }
  }
  return out;
}

function parseFixed<T>(
  raw: unknown,
  cap: number,
  sanitize: (item: unknown) => T | null,
): T[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: T[] = [];
  for (const item of raw.slice(0, cap)) {
    const entry = sanitize(item);
    if (entry !== null) {
      out.push(entry);
    }
  }
  return out;
}

/**
 * Validate a stored value. A 0.3.x save (no `version`) loads as version 1 with
 * events only; a newer version or anything malformed gives `null`. Every
 * element is validated and scrubbed again, so saves written by an older
 * release are cleaned retroactively.
 */
export function parseSession(raw: string): ParsedSession | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !isRecord(value) ||
    !isFiniteNumber(value.savedAt) ||
    typeof value.session !== 'string' ||
    !isFiniteNumber(value.startedAt) ||
    !Array.isArray(value.events)
  ) {
    return null;
  }
  const version = value.version === undefined ? 1 : value.version;
  if (version !== 1 && version !== SESSION_VERSION) {
    return null;
  }
  const events = parseList(TRACKS.timeline, value.events) ?? [];
  const parsed: ParsedSession = {
    version,
    reason: version === 1 || !isReason(value.reason) ? 'unknown' : value.reason,
    savedAt: value.savedAt,
    session: value.session,
    startedAt: value.startedAt,
    events,
  };
  if (version === 1) {
    return parsed;
  }
  parsed.performance = parseList(TRACKS.performance, value.performance);
  parsed.network = parseList(TRACKS.network, value.network);
  parsed.logs = parseList(TRACKS.logs, value.logs);
  parsed.pushes = parseList(TRACKS.pushes, value.pushes);
  parsed.sockets = parseList(TRACKS.sockets, value.sockets);
  parsed.screens = parseFixed(value.screens, SCREENS_CAP, sanitizeScreen);
  parsed.startup = sanitizeStartup(value.startup) ?? undefined;
  parsed.device = sanitizeDevice(value.device) ?? undefined;
  return parsed;
}

/**
 * The public shape: a 0.3.x save keeps exactly its old fields. The lists are
 * copies, so a host that sorts them cannot disturb the replay's indexes.
 */
export function toPersistedSession(parsed: ParsedSession): PersistedSession {
  const base: PersistedSession = {
    savedAt: parsed.savedAt,
    session: parsed.session,
    startedAt: parsed.startedAt,
    events: parsed.events.slice(),
  };
  if (parsed.version < 2) {
    return base;
  }
  return {
    ...base,
    version: parsed.version,
    reason: parsed.reason,
    performance: parsed.performance?.slice(),
    network: parsed.network?.slice(),
    logs: parsed.logs?.slice(),
    pushes: parsed.pushes?.slice(),
    sockets: parsed.sockets?.slice(),
    screens: parsed.screens?.slice(),
    device: parsed.device,
    startup: parsed.startup,
  };
}
