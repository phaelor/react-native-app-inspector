import type { InspectorState } from './store';
import {
  TRACKS,
  TRACK_LIST,
  type Track,
  type TrackData,
  type TrackKey,
} from './tracks';
import type {
  ModuleFlags,
  NetworkLogEntry,
  PerformanceSample,
  SocketLogEntry,
  TimelineEvent,
} from './types';
import type { ParsedSession, PersistReason } from '../modules/persistence';
import { socketsAsOf } from '../modules/websocket/asOf';

// Past this a sample no longer describes the moment, and a hole between two
// samples is reported as a gap.
const SAMPLE_REACH_MS = 3000;

export type TrackSlices = Pick<InspectorState, TrackKey>;

export interface SessionDescriptor {
  origin: 'live' | 'previous';
  startedAt: number;
  /** First moment of the axis: the session start or the first entry. */
  t0: number;
  /** The moment the live state was frozen, or the save time. */
  t1: number;
  savedAt?: number;
  reason?: PersistReason;
  /** The first fatal error on the timeline. */
  crash: { at: number; message: string } | null;
  /** A slice that was not recorded differs from one that is empty. */
  present: Record<TrackKey | 'screens' | 'startup' | 'device', boolean>;
}

export interface ReplaySource {
  data: TrackData;
  descriptor: SessionDescriptor;
}

export interface ReplayState {
  t: number;
  state: TrackSlices;
  /** Started by `t` and not yet in `state.network`. */
  inFlightIds: ReadonlySet<string>;
  screen: string | null;
  /** The performance sample describing `t`, or `null` if none is near. */
  sample: PerformanceSample | null;
}

export interface SessionBounds {
  start: number;
  end: number;
  perTrack: Partial<Record<TrackKey, [number, number]>>;
  /** Pairs of consecutive samples more than `SAMPLE_REACH_MS` apart. */
  perfGaps: Array<[number, number]>;
}

export interface ReplayMarks {
  problems: number[];
  crashes: number[];
  screens: number[];
  steps: number[];
}

interface Index {
  /** Non-decreasing: the key of entry i is never below the key before it. */
  keys: number[];
  slice: { cursor: number; value: unknown[] } | null;
  gaps: Array<[number, number]> | null;
  pending: Set<string> | null;
  sockets: { key: string; value: readonly SocketLogEntry[] } | null;
}

const NO_IDS: ReadonlySet<string> = new Set<string>();
// One empty list for a track a source does not have, so repeated calls return
// the same array.
const NO_ENTRIES: readonly unknown[] = Object.freeze([]);
// Buffers replace their arrays and never mutate them, so an array identifies
// its index. The length check only guards against a push; a source that
// reorders its array in place would keep a stale index.
const indexes = new WeakMap<readonly unknown[], Index>();

function indexOf(track: Track<unknown>, entries: readonly unknown[]): Index {
  const known = indexes.get(entries);
  if (known && known.keys.length === entries.length) {
    return known;
  }
  // A backward wall-clock step must not reorder what was recorded. A
  // non-finite end (a NaN stamp, an overflowing span) would pin every later key,
  // so it joins at the key before it.
  const keys: number[] = [];
  let previous = -Infinity;
  for (const entry of entries) {
    const end = track.end(entry);
    if (Number.isFinite(end)) {
      previous = Math.max(end, previous);
    }
    keys.push(previous);
  }
  const firstFinite = keys.find(Number.isFinite);
  if (firstFinite !== undefined) {
    for (let i = 0; keys[i] === -Infinity; i++) {
      keys[i] = firstFinite;
    }
  }
  const built: Index = {
    keys,
    slice: null,
    gaps: null,
    pending: null,
    sockets: null,
  };
  indexes.set(entries, built);
  return built;
}

/** How many keys are at or below `t`. */
function countUpTo(keys: readonly number[], t: number): number {
  let low = 0;
  let high = keys.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((keys[mid] as number) <= t) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

function entriesOf(data: TrackData, track: Track<unknown>) {
  const entries: readonly unknown[] | undefined = data[track.key];
  return entries ?? NO_ENTRIES;
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const id of a) {
    if (!b.has(id)) {
      return false;
    }
  }
  return true;
}

function pendingRequests(
  entries: readonly NetworkLogEntry[],
  index: Index,
  cursor: number,
  t: number,
): ReadonlySet<string> {
  if (cursor === entries.length) {
    return NO_IDS;
  }
  const ids = new Set<string>();
  for (let i = cursor; i < entries.length; i++) {
    const entry = entries[i];
    if (entry && TRACKS.network.time(entry) <= t) {
      ids.add(entry.id);
    }
  }
  if (index.pending && sameIds(index.pending, ids)) {
    return index.pending;
  }
  index.pending = ids;
  return ids;
}

/** Moves within which no connection changed return the same list. */
function socketsAt(
  index: Index,
  known: readonly SocketLogEntry[],
  t: number,
): readonly SocketLogEntry[] {
  const value = socketsAsOf(known, t);
  if (value === known) {
    return known;
  }
  const key = value
    .map((entry) => `${entry.id}:${entry.state}:${entry.frames.length}`)
    .join('|');
  if (index.sockets?.key !== key) {
    index.sockets = { key, value };
  }
  return index.sockets.value;
}

function screenAt(
  events: readonly TimelineEvent[],
  eventCursor: number,
  samples: readonly PerformanceSample[],
  sampleCursor: number,
): string | null {
  // An interaction is stamped when the tap ends but carries the screen the tap
  // began on.
  for (let i = eventCursor - 1; i >= 0; i--) {
    const event = events[i];
    if (event && event.type !== 'interaction' && event.screen !== undefined) {
      return event.screen;
    }
  }
  return samples[sampleCursor - 1]?.screen ?? null;
}

/**
 * What the inspector held at `t`, as recorded: each list is the prefix of
 * entries that had joined it by `t` (a connection also gets back the state it
 * had then). Before a list's first entry it may have
 * been evicted, which is not "nothing happened": compare `t` with
 * {@link sessionBounds}. When `t` has not moved past the last entry, the
 * source arrays themselves come back.
 */
export function stateAt(t: number, data: TrackData): ReplayState {
  const slices: Record<string, readonly unknown[]> = {};
  for (const track of TRACK_LIST) {
    const entries = entriesOf(data, track);
    const index = indexOf(track, entries);
    const cursor = countUpTo(index.keys, t);
    if (cursor === entries.length) {
      slices[track.key] = entries;
      continue;
    }
    if (index.slice?.cursor !== cursor) {
      index.slice = { cursor, value: entries.slice(0, cursor) };
    }
    slices[track.key] = index.slice.value;
  }

  const connections = entriesOf(data, TRACKS.sockets) as SocketLogEntry[];
  slices.sockets = socketsAt(
    indexOf(TRACKS.sockets, connections),
    slices.sockets as SocketLogEntry[],
    t,
  );

  const events = data.timeline;
  const samples = data.performance;
  const requests = data.network;
  const eventCursor = countUpTo(indexOf(TRACKS.timeline, events).keys, t);
  const perf = indexOf(TRACKS.performance, samples);
  const sampleCursor = countUpTo(perf.keys, t);
  const sampleKey = perf.keys[sampleCursor - 1];
  const net = indexOf(TRACKS.network, requests);

  return {
    t,
    // Each slice is the prefix of its own track, as the loop built it.
    state: slices as TrackSlices,
    inFlightIds: pendingRequests(requests, net, countUpTo(net.keys, t), t),
    screen: screenAt(events, eventCursor, samples, sampleCursor),
    sample:
      sampleKey !== undefined && t - sampleKey <= SAMPLE_REACH_MS
        ? (samples[sampleCursor - 1] ?? null)
        : null,
  };
}

export function sessionBounds(data: TrackData): SessionBounds | null {
  const perTrack: SessionBounds['perTrack'] = {};
  let start = Infinity;
  let end = -Infinity;
  for (const track of TRACK_LIST) {
    const entries = entriesOf(data, track);
    const { keys } = indexOf(track, entries);
    const first = keys[0];
    const last = keys[keys.length - 1];
    if (!Number.isFinite(first) || !Number.isFinite(last)) {
      continue;
    }
    perTrack[track.key] = [first as number, last as number];
    start = Math.min(start, first as number);
    end = Math.max(end, last as number);
  }
  if (start === Infinity) {
    return null;
  }
  return { start, end, perTrack, perfGaps: perfGaps(data.performance) };
}

function perfGaps(samples: readonly PerformanceSample[]) {
  const index = indexOf(TRACKS.performance, samples);
  if (!index.gaps) {
    const gaps: Array<[number, number]> = [];
    for (let i = 1; i < index.keys.length; i++) {
      const before = index.keys[i - 1] as number;
      const after = index.keys[i] as number;
      if (after - before > SAMPLE_REACH_MS) {
        gaps.push([before, after]);
      }
    }
    index.gaps = gaps;
  }
  return index.gaps.map((gap): [number, number] => [gap[0], gap[1]]);
}

function isFatal(event: TimelineEvent): boolean {
  return event.type === 'error' && event.data?.fatal === true;
}

// `at` is the moment the event joins the timeline, so seeking to it shows it.
function findCrash(events: readonly TimelineEvent[]) {
  const i = events.findIndex(isFatal);
  const fatal = events[i];
  const at = indexOf(TRACKS.timeline, events).keys[i];
  // An event with no usable stamp has no moment to seek to.
  return fatal && at !== undefined && Number.isFinite(at)
    ? { at, message: fatal.label }
    : null;
}

/**
 * Where the scrubber can snap and step, from the timeline only: performance
 * samples come every second and would bury the events, and network rows are
 * stamped by another clock path that disagrees with "as of t" by the delivery
 * lag.
 */
export function replayMarks(data: TrackData): ReplayMarks {
  const { keys } = indexOf(TRACKS.timeline, data.timeline);
  const marks: ReplayMarks = {
    problems: [],
    crashes: [],
    screens: [],
    steps: [],
  };
  data.timeline.forEach((event, i) => {
    const key = keys[i] as number;
    // Only a list with no finite stamp at all leaves a key unusable.
    if (!Number.isFinite(key)) {
      return;
    }
    if (event.severity === 'error') {
      marks.problems.push(key);
    }
    if (isFatal(event)) {
      marks.crashes.push(key);
    }
    if (event.type === 'navigation') {
      marks.screens.push(key);
    }
  });
  marks.steps = Array.from(new Set(keys.filter(Number.isFinite)));
  return marks;
}

function descriptorBounds(data: TrackData, startedAt: number, t1: number) {
  const bounds = sessionBounds(data);
  return {
    t0: bounds ? Math.min(startedAt, bounds.start) : startedAt,
    t1,
  };
}

/** A loaded session; builds nothing but plain data. */
export function sessionSource(parsed: ParsedSession): ReplaySource {
  const data: TrackData = {
    timeline: parsed.events,
    performance: parsed.performance ?? [],
    network: parsed.network ?? [],
    logs: parsed.logs ?? [],
    pushes: parsed.pushes ?? [],
    sockets: parsed.sockets ?? [],
  };
  return {
    data,
    descriptor: {
      origin: 'previous',
      startedAt: parsed.startedAt,
      ...descriptorBounds(data, parsed.startedAt, parsed.savedAt),
      savedAt: parsed.savedAt,
      reason: parsed.reason,
      crash: findCrash(parsed.events),
      present: {
        timeline: true,
        performance: parsed.performance !== undefined,
        network: parsed.network !== undefined,
        logs: parsed.logs !== undefined,
        pushes: parsed.pushes !== undefined,
        sockets: parsed.sockets !== undefined,
        screens: parsed.screens !== undefined,
        startup: parsed.startup !== undefined,
        device: parsed.device !== undefined,
      },
    },
  };
}

/**
 * The live state, frozen at `pausedAt`. `modules` are the flags the session is
 * saved with: a module that is off is absent, as in a saved session.
 */
export function replaySourceFromState(
  state: Pick<InspectorState, TrackKey | 'device' | 'screens' | 'startup'>,
  startedAt: number,
  pausedAt: number,
  modules: Required<
    Pick<ModuleFlags, 'performance' | 'network' | 'logs' | 'slowScreens'>
  >,
): ReplaySource {
  const data: TrackData = {
    timeline: state.timeline,
    performance: state.performance,
    network: state.network,
    logs: state.logs ?? [],
    pushes: state.pushes ?? [],
    sockets: state.sockets ?? [],
  };
  return {
    data,
    descriptor: {
      origin: 'live',
      startedAt,
      ...descriptorBounds(data, startedAt, pausedAt),
      crash: findCrash(state.timeline),
      present: {
        timeline: true,
        performance: modules.performance,
        network: modules.network,
        logs: modules.logs,
        pushes: true,
        sockets: modules.network,
        screens: modules.slowScreens,
        startup: true,
        device: state.device !== null,
      },
    },
  };
}
