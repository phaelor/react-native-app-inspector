import type { ReplayMarks } from '../../core/stateAt';

export interface Range {
  start: number;
  end: number;
}

/** Space left clear at each end of the rail so the knob is not clipped. */
export const RAIL_INSET = 10;
/** Movement below this (points) is a tap, not a drag. */
export const DRAG_THRESHOLD = 6;
/** A tap snaps to a mark this close (points). */
export const SNAP_PX = 12;
const BUCKET_PX = 3;
const STEP_FALLBACK_MS = 1000;

export type TickKind = 'crash' | 'problem' | 'screen';
const PRIORITY: Record<TickKind, number> = { crash: 0, problem: 1, screen: 2 };

export interface Tick {
  kind: TickKind;
  x: number;
  t: number;
}

const clamp = (n: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, n));

/** Where on a band `width` wide the moment `t` sits (rail inset included). */
export function tToX(t: number, width: number, range: Range): number {
  const span = width - 2 * RAIL_INSET;
  if (span <= 0 || range.end <= range.start) {
    return RAIL_INSET;
  }
  const f = clamp((t - range.start) / (range.end - range.start), 0, 1);
  return RAIL_INSET + f * span;
}

/** The moment under the finger at `x`, clamped to the range. */
export function xToT(x: number, width: number, range: Range): number {
  const span = width - 2 * RAIL_INSET;
  if (span <= 0 || range.end <= range.start) {
    return range.start;
  }
  const f = clamp((x - RAIL_INSET) / span, 0, 1);
  return range.start + f * (range.end - range.start);
}

/** The marks as ticks, one per 3 points per lane; a crash wins a bucket. */
export function bucketTicks(
  marks: Pick<ReplayMarks, 'crashes' | 'problems' | 'screens'>,
  width: number,
  range: Range,
): Tick[] {
  const lanes: Array<Map<number, Tick>> = [new Map(), new Map()];
  const add = (lane: number, kind: TickKind, t: number): void => {
    const x = tToX(t, width, range);
    const bucket = Math.floor(x / BUCKET_PX);
    const held = lanes[lane]?.get(bucket);
    if (!held || PRIORITY[kind] < PRIORITY[held.kind]) {
      lanes[lane]?.set(bucket, { kind, x, t });
    }
  };
  marks.screens.forEach((t) => add(1, 'screen', t));
  marks.problems.forEach((t) => add(0, 'problem', t));
  marks.crashes.forEach((t) => add(0, 'crash', t));
  return lanes.flatMap((lane) => Array.from(lane.values()));
}

/** The mark a tap at `x` snaps to: nearest within 12 pt, ties crash first. */
export function snapToMark(
  x: number,
  width: number,
  range: Range,
  marks: Pick<ReplayMarks, 'crashes' | 'problems' | 'screens'>,
): number | null {
  const candidates: Array<{ t: number; dist: number; priority: number }> = [];
  (['crash', 'problem', 'screen'] as const).forEach((kind) => {
    const list =
      kind === 'crash'
        ? marks.crashes
        : kind === 'problem'
          ? marks.problems
          : marks.screens;
    for (const t of list) {
      const dist = Math.abs(tToX(t, width, range) - x);
      if (dist <= SNAP_PX) {
        candidates.push({ t, dist, priority: PRIORITY[kind] });
      }
    }
  });
  candidates.sort((a, b) => a.dist - b.dist || a.priority - b.priority);
  return candidates[0]?.t ?? null;
}

/**
 * The moment a step button moves to: the neighbouring step, then the end of
 * the range; with no steps at all, one second. `null` at the end.
 */
export function stepTarget(
  dir: -1 | 1,
  t: number,
  steps: readonly number[],
  range: Range,
): number | null {
  if (dir < 0 ? t <= range.start : t >= range.end) {
    return null;
  }
  if (steps.length === 0) {
    return clamp(t + dir * STEP_FALLBACK_MS, range.start, range.end);
  }
  let lo = 0;
  let hi = steps.length;
  // First index whose step is above t (dir > 0) or at/above t (dir < 0).
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const step = steps[mid] as number;
    if (dir < 0 ? step < t : step <= t) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const found = dir < 0 ? steps[lo - 1] : steps[lo];
  if (found === undefined) {
    return dir < 0 ? range.start : range.end;
  }
  return clamp(found, range.start, range.end);
}
