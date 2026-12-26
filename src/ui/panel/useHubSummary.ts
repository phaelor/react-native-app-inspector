import { useEffect, useMemo, useState } from 'react';
import { AppInspector } from '../../core';
import type { InspectorState } from '../../core';
import type { Replay } from '../replay/useReplay';
import { isFailedRequest } from './NetworkTab';
import { EMPTY_LOGS, countProblems } from './logsView';

const REFRESH_MS = 1000;

/** Everything the hub shows, as primitives so rows can compare them. */
export interface HubSummary {
  uiFps?: number;
  jsFps?: number;
  cpu?: number;
  mb?: number;
  errors: number;
  failed: number;
  logProblems: number;
  tapMs?: number;
  pushes: number;
  fps?: number;
  worstScreen?: string;
  worstScore?: number;
  tti?: number;
  screen?: string;
}

const average = (values: readonly number[]): number | undefined =>
  values.length > 0
    ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length)
    : undefined;

function summarize(state: InspectorState, replay: Replay | null): HubSummary {
  const sample =
    replay?.at.sample ?? state.performance[state.performance.length - 1];
  let errors = 0;
  let screen: string | undefined;
  const taps: number[] = [];
  for (const event of state.timeline) {
    if (event.severity === 'error') {
      errors += 1;
    }
    if (event.type === 'interaction' && event.durationMs !== undefined) {
      taps.push(event.durationMs);
    }
    // A tap carries the screen it began on, which it may have just left.
    if (event.type !== 'interaction' && event.screen) {
      screen = event.screen;
    }
  }
  // Screen scores cover the whole session, so a replayed moment has none.
  const worst = replay
    ? undefined
    : state.screens.reduce<InspectorState['screens'][number] | undefined>(
        (low, s) => (low && low.score <= s.score ? low : s),
        undefined,
      );
  return {
    uiFps: sample && sample.uiFps > 0 ? sample.uiFps : undefined,
    jsFps: sample && sample.jsFps > 0 ? sample.jsFps : undefined,
    cpu: sample?.cpuPercent,
    mb:
      sample?.usedMemoryMb !== undefined
        ? Math.round(sample.usedMemoryMb)
        : undefined,
    errors,
    failed: state.network.filter(isFailedRequest).length,
    logProblems: countProblems(state.logs ?? EMPTY_LOGS),
    tapMs: average(taps),
    pushes: state.pushes?.length ?? 0,
    fps: average(state.performance.map((s) => s.jsFps).filter((v) => v > 0)),
    worstScreen: worst?.screen,
    worstScore: worst?.score,
    tti: state.startup.timeToInteractiveMs,
    screen: replay
      ? (replay.at.screen ?? undefined)
      : (screen ?? sample?.screen),
  };
}

const same = (a: HubSummary, b: HubSummary): boolean =>
  (Object.keys(b) as Array<keyof HubSummary>).every((k) => a[k] === b[k]);

const readLive = (): HubSummary =>
  summarize(AppInspector.getStore().getState(), null);

/**
 * The hub's figures. Live, they refresh at most once a second however often
 * the store emits; paused or previous, they follow the replayed moment.
 */
export function useHubSummary(
  replayState: InspectorState | null,
  replay: Replay | null,
): HubSummary {
  const live = replay === null;
  const [current, setCurrent] = useState(readLive);

  useEffect(() => {
    if (!live) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = (): void => {
      timer = null;
      const next = readLive();
      setCurrent((last) => (same(last, next) ? last : next));
    };
    refresh();
    const unsubscribe = AppInspector.getStore().subscribe(() => {
      timer ??= setTimeout(refresh, REFRESH_MS);
    });
    return () => {
      unsubscribe();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [live]);

  const replayed = useMemo(
    () => (replay && replayState ? summarize(replayState, replay) : null),
    [replay, replayState],
  );
  return replayed ?? current;
}
