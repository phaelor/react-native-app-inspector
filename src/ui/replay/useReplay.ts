import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppInspector } from '../../core';
import type { InspectorState } from '../../core';
import {
  replayMarks,
  replaySourceFromState,
  sessionBounds,
  sessionSource,
  stateAt,
  type ReplayMarks,
  type ReplaySource,
  type ReplayState,
  type SessionBounds,
} from '../../core/stateAt';
import type { ParsedSession } from '../../modules/persistence';
import type { Range } from './math';

export type ReplayMode = 'live' | 'paused' | 'previous';

/** Less data than this is not worth a slider. */
export const MIN_SCRUB_MS = 1000;

type Held =
  { mode: 'paused'; base: InspectorState; at: number } | { mode: 'previous' };

/** What stays put while T moves: one per paused or opened session. */
interface Frame {
  source: ReplaySource;
  base: InspectorState;
  marks: ReplayMarks;
  bounds: SessionBounds | null;
  range: Range;
  scrubbable: boolean;
  /** Where the view opens: the pause, the crash, or the last save. */
  initialT: number;
}

export interface Replay extends Frame {
  /** The committed moment. */
  t: number;
  at: ReplayState;
}

export interface UseReplay {
  mode: ReplayMode;
  /** What the tabs show: the live state, or the session as of T. */
  state: InspectorState;
  replay: Replay | null;
  /** The previous session was opened since the modal mounted. */
  openedPrevious: boolean;
  pause: () => void;
  goLive: () => void;
  openPrevious: () => void;
  setT: (t: number) => void;
}

const clamp = (n: number, { start, end }: Range): number =>
  Math.min(end, Math.max(start, n));

// A previous session read without a crash opens on the last save.
function previousBase(parsed: ParsedSession): InspectorState {
  return {
    network: parsed.network ?? [],
    actions: [],
    device: parsed.device ?? null,
    performance: parsed.performance ?? [],
    renders: [],
    startup: parsed.startup ?? { marks: [] },
    timeline: parsed.events,
    screens: parsed.screens ?? [],
    logs: parsed.logs ?? [],
    pushes: parsed.pushes ?? [],
    sockets: parsed.sockets ?? [],
  };
}

function buildFrame(
  source: ReplaySource,
  base: InspectorState,
  landOnCrash: boolean,
): Frame {
  const { descriptor, data } = source;
  const bounds = sessionBounds(data);
  const start = bounds ? bounds.start : descriptor.t0;
  // The end is never before the last entry, so the parked view is the whole
  // frozen state, by identity, even when a clock ran slightly ahead.
  const end = Math.max(descriptor.t1, bounds ? bounds.end : descriptor.t1);
  const range = { start: Math.min(start, end), end };
  return {
    source,
    base,
    marks: replayMarks(data),
    bounds,
    range,
    scrubbable: bounds !== null && end - start >= MIN_SCRUB_MS,
    initialT: clamp(
      landOnCrash && descriptor.crash ? descriptor.crash.at : end,
      range,
    ),
  };
}

/**
 * The inspector's three states: live, paused (replay parked at the end of the
 * frozen live state) and a previous session. Nothing here touches the live
 * capture modules: a view is built from plain data and `stateAt`.
 *
 * `onSwitch` runs when the view changes session (not on live to paused), so
 * the caller can drop a search or a detail that belongs to the other one.
 */
export function useReplay(
  live: InspectorState,
  previous: ParsedSession | null,
  onSwitch?: () => void,
  /** Reads the state at the moment of pausing, when `live` may lag behind. */
  latest?: () => InspectorState,
): UseReplay {
  const [held, setHeld] = useState<Held | null>(null);
  const [committed, setCommitted] = useState<number | null>(null);
  const [openedPrevious, setOpenedPrevious] = useState(false);
  const switched = useRef(onSwitch);
  switched.current = onSwitch;

  const mode: ReplayMode =
    held?.mode === 'previous' && previous
      ? 'previous'
      : held?.mode === 'paused'
        ? 'paused'
        : 'live';

  // The saved session went away under an open view (Clear from the host).
  const orphaned = held?.mode === 'previous' && !previous;
  useEffect(() => {
    if (orphaned) {
      setHeld(null);
      setCommitted(null);
      switched.current?.();
    }
  }, [orphaned]);

  const frame = useMemo<Frame | null>(() => {
    if (held?.mode === 'paused') {
      const { modules } = AppInspector.getConfig();
      const source = replaySourceFromState(
        held.base,
        AppInspector.getTimeline().getStartedAt(),
        held.at,
        {
          performance: Boolean(modules.performance),
          network: Boolean(modules.network),
          logs: Boolean(modules.logs),
          slowScreens: Boolean(modules.slowScreens),
        },
      );
      return buildFrame(source, held.base, false);
    }
    if (held?.mode === 'previous' && previous) {
      return buildFrame(sessionSource(previous), previousBase(previous), true);
    }
    return null;
  }, [held, previous]);

  const t = frame ? clamp(committed ?? frame.initialT, frame.range) : 0;
  const at = useMemo(
    () => (frame ? stateAt(t, frame.source.data) : null),
    [frame, t],
  );
  const slices = at?.state;
  const timeline = slices?.timeline;
  const performance = slices?.performance;
  const network = slices?.network;
  const logs = slices?.logs;
  const pushes = slices?.pushes;
  const sockets = slices?.sockets;
  const state = useMemo(
    () =>
      frame && timeline && performance && network && logs && pushes && sockets
        ? {
            ...frame.base,
            timeline,
            performance,
            network,
            logs,
            pushes,
            sockets,
          }
        : null,
    [frame, timeline, performance, network, logs, pushes, sockets],
  );
  const replay = useMemo<Replay | null>(
    () => (frame && at ? { ...frame, t, at } : null),
    [frame, at, t],
  );

  const pause = useCallback(() => {
    if (held === null) {
      const base = latest ? latest() : live;
      setHeld({ mode: 'paused', base, at: Date.now() });
      setCommitted(null);
    }
  }, [held, live, latest]);
  const goLive = useCallback(() => {
    if (held === null) {
      return;
    }
    setHeld(null);
    setCommitted(null);
    if (held.mode === 'previous') {
      switched.current?.();
    }
  }, [held]);
  const openPrevious = useCallback(() => {
    if (!previous) {
      return;
    }
    setHeld({ mode: 'previous' });
    setCommitted(null);
    setOpenedPrevious(true);
    switched.current?.();
  }, [previous]);

  return {
    mode,
    state: state ?? live,
    replay,
    openedPrevious,
    pause,
    goLive,
    openPrevious,
    setT: setCommitted,
  };
}
