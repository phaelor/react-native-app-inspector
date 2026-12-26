import { memo, useMemo } from 'react';
import type { ReactElement } from 'react';
import { Text, View } from 'react-native';
import type { InspectorState } from '../../core';
import type { PerformanceSample } from '../../core/types';
import { formatSpan } from '../replay/format';
import type { ReplayView } from '../replay/view';
import { usePerfSeries } from '../usePerfSeries';
import { Card } from './Card';
import { DetailRows } from './DetailRows';
import { EmptyState } from './EmptyState';
import { LineChart } from './LineChart';
import { ReplayNote } from './ReplayNote';
import { SectionPage } from './SectionPage';
import { themed } from './themed';
import { fpsTone, toneColor, type Tone } from './tone';

const WINDOW = 60;
const FPS_GRID = [60, 30];

const useStyles = themed((t) => ({
  card: { borderRadius: 16, padding: 16, marginTop: 16 },
  head: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'baseline' as const,
    gap: 8,
  },
  title: { color: t.label, fontSize: 15, fontWeight: '600' as const },
  caption: { color: t.secondary, fontSize: 13 },
  reading: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    gap: 6,
    marginTop: 6,
    marginBottom: 8,
  },
  big: {
    fontSize: 40,
    lineHeight: 44,
    fontWeight: '700' as const,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums' as const],
  },
  unit: { color: t.secondary, fontSize: 15 },
  stats: { flexDirection: 'row' as const, marginTop: 10 },
  stat: {
    flex: 1,
    color: t.label,
    fontSize: 13,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
  },
  statLabel: { color: t.secondary, fontWeight: '400' as const },
  pair: { flexDirection: 'row' as const, gap: 12, marginTop: 12 },
  small: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  smallValue: {
    color: t.label,
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '700' as const,
    marginTop: 4,
    marginBottom: 6,
    fontVariant: ['tabular-nums' as const],
  },
  smallUnit: { fontSize: 17, fontWeight: '600' as const },
  rows: { marginTop: 12 },
}));

const positive = (values: readonly number[]): number[] =>
  values.filter((value) => value > 0);

/** How far apart samples are, from the samples themselves. */
function cadence(samples: readonly PerformanceSample[]): string | null {
  const gaps = samples
    .slice(1)
    .map((s, i) => s.timestamp - samples[i]!.timestamp)
    .sort((a, b) => a - b);
  const gap = gaps[Math.floor(gaps.length / 2)];
  if (gap === undefined || gap <= 0) {
    return null;
  }
  return Math.abs(gap - 1000) < 250
    ? 'sampled every second'
    : `sampled every ${(gap / 1000).toFixed(1)} s`;
}

function SmallChart({
  title,
  caption,
  value,
  unit,
  data,
}: {
  title: string;
  caption?: string;
  value: string | undefined;
  unit: string;
  data: readonly number[];
}): ReactElement {
  const { styles } = useStyles();
  return (
    <Card style={styles.small}>
      <View style={styles.head}>
        <Text style={styles.title}>{title}</Text>
        {caption ? <Text style={styles.caption}>{caption}</Text> : null}
      </View>
      <Text style={styles.smallValue} numberOfLines={1} adjustsFontSizeToFit>
        {value ?? '—'}
        {value !== undefined ? (
          <Text style={styles.smallUnit}>{unit}</Text>
        ) : null}
      </Text>
      <LineChart
        data={data}
        height={36}
        accessibilityLabel={`${title} over recent samples`}
      />
    </Card>
  );
}

/** Frame rate, CPU and memory over recent samples, and the latest readings. */
function PerformanceTabBase({
  state,
  view,
  sample = null,
  t,
}: {
  state: InspectorState;
  view?: ReplayView;
  /** The sample at the shown moment, when replaying and there is one. */
  sample?: PerformanceSample | null;
  /** The shown moment; needed only without a `sample`. */
  t?: number;
}): ReactElement {
  const { styles, theme } = useStyles();
  const samples = state.performance;
  const recent = useMemo(() => samples.slice(-WINDOW), [samples]);
  const series = usePerfSeries(samples, WINDOW);
  // The series hold 0 for a missing reading.
  const fps = useMemo(() => positive(series.jsFps), [series]);
  const cpu = useMemo(
    () =>
      recent.flatMap((s) => (s.cpuPercent !== undefined ? [s.cpuPercent] : [])),
    [recent],
  );
  const memory = useMemo(() => positive(series.usedMemoryMb), [series]);
  // A replayed moment has the sample near it or none: an older one would pass
  // for the state at that moment.
  const latest: PerformanceSample | undefined = view
    ? (sample ?? undefined)
    : samples[samples.length - 1];
  const lastSample = samples[samples.length - 1];

  if (!latest && !(view && lastSample)) {
    return (
      <SectionPage title="Performance">
        <EmptyState
          message={
            !view
              ? 'Waiting for samples…'
              : view.previous && view.total.performance === 0
                ? 'No performance samples in this saved session.'
                : !view.previous && !view.present.performance
                  ? 'Performance capture is off.'
                  : 'No performance samples before this moment.'
          }
        />
      </SectionPage>
    );
  }

  const lowest = fps.length ? Math.min(...fps) : undefined;
  const average = fps.length
    ? Math.round(fps.reduce((a, b) => a + b, 0) / fps.length)
    : undefined;
  const span = recent.length
    ? Math.round(
        (recent[recent.length - 1]!.timestamp - recent[0]!.timestamp) / 1000,
      )
    : 0;
  // Over the charted span, like Lowest: the latest sample alone would hide a
  // freeze the chart still shows.
  const janky = recent.reduce((sum, s) => sum + s.jankyFrames, 0);
  const longest = Math.max(0, ...recent.map((s) => s.longestFrameMs));
  const mode = !view ? 'Live' : view.previous ? 'Previous session' : 'Paused';
  const every = cadence(recent);
  const jsTone: Tone = latest ? fpsTone(latest.jsFps) : 'secondary';

  const stat = (label: string, value: number, tone: Tone = 'default') => (
    <Text style={[styles.stat, { color: toneColor(theme, tone) }]}>
      <Text style={styles.statLabel}>{`${label} `}</Text>
      {value}
    </Text>
  );
  const reading = (
    value: (s: PerformanceSample) => string | undefined,
  ): string | undefined => (latest ? value(latest) : '—');

  return (
    <SectionPage
      title="Performance"
      subtitle={every ? `${mode} · ${every}` : mode}
    >
      {t !== undefined && lastSample && !latest ? (
        <ReplayNote>
          {`No performance sample at this moment. Charts end ${formatSpan(t - lastSample.timestamp)} earlier.`}
        </ReplayNote>
      ) : null}
      <Card style={styles.card}>
        <View style={styles.head}>
          <Text style={styles.title}>Frame rate</Text>
          {span > 0 ? (
            <Text style={styles.caption}>{`last ${span} s`}</Text>
          ) : null}
        </View>
        <View style={styles.reading}>
          <Text style={[styles.big, { color: toneColor(theme, jsTone) }]}>
            {latest ? String(latest.jsFps) : '—'}
          </Text>
          <Text style={styles.unit}>fps · JS thread</Text>
        </View>
        <LineChart
          data={fps}
          max={60}
          gridLines={FPS_GRID}
          markLowest
          accessibilityLabel={
            lowest === undefined
              ? 'JS frame rate: no readings'
              : `JS frame rate, average ${average}, lowest ${lowest}`
          }
        />
        <View style={styles.stats}>
          {latest && latest.uiFps > 0 ? stat('UI', latest.uiFps) : null}
          {average !== undefined ? stat('Average', average) : null}
          {lowest !== undefined
            ? stat(
                'Lowest',
                lowest,
                fpsTone(lowest) === 'good' ? 'default' : fpsTone(lowest),
              )
            : null}
        </View>
      </Card>
      {cpu.length > 0 || memory.length > 0 ? (
        <View style={styles.pair}>
          {cpu.length > 0 ? (
            <SmallChart
              title="CPU"
              value={latest?.cpuPercent?.toString()}
              unit="%"
              data={cpu}
            />
          ) : null}
          {memory.length > 0 ? (
            <SmallChart
              title="Memory"
              caption="RSS"
              value={latest?.usedMemoryMb?.toString()}
              unit=" MB"
              data={memory}
            />
          ) : null}
        </View>
      ) : null}
      <View style={styles.rows}>
        <DetailRows
          rows={[
            {
              label: 'Janky frames',
              value: span > 0 ? `${janky} in ${span} s` : String(janky),
              tone: janky > 0 ? 'warn' : 'secondary',
            },
            {
              label: 'Longest frame',
              value: `${longest} ms`,
              tone: longest >= 100 ? 'warn' : 'secondary',
            },
            recent.some((s) => s.jsHeapUsedMb !== undefined) && {
              label: 'JS heap',
              value: reading((s) =>
                s.jsHeapUsedMb !== undefined
                  ? `${s.jsHeapUsedMb} MB`
                  : undefined,
              ),
            },
          ]}
        />
      </View>
    </SectionPage>
  );
}

export const PerformanceTab = memo(PerformanceTabBase);
