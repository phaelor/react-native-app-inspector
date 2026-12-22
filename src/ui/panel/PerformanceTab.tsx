import { memo } from 'react';
import type { ReactElement } from 'react';
import { Text, View } from 'react-native';
import type { InspectorState } from '../../core';
import type { PerformanceSample } from '../../core/types';
import { Row } from './Row';
import { Sparkline } from '../Sparkline';
import { usePerfSeries } from '../usePerfSeries';
import { fpsColor } from '../theme';
import { usePanelStyles } from './styles';
import { formatSpan } from '../replay/format';
import type { ReplayView } from '../replay/view';
import { ReplayNote } from './ReplayNote';

function mb(value: number | undefined): string {
  return value !== undefined ? `${value} MB` : 'n/a';
}

function Chart({
  label,
  value,
  values,
  color,
  max,
}: {
  label: string;
  value: string;
  values: number[];
  color: string;
  max?: number;
}): ReactElement {
  const { styles } = usePanelStyles();
  return (
    <View style={styles.chartRow}>
      <View style={styles.chartHead}>
        <Text style={styles.chartLabel}>{label}</Text>
        <Text style={styles.chartValue}>{value}</Text>
      </View>
      <Sparkline values={values} color={color} height={28} max={max} />
    </View>
  );
}

/** Live JS/UI FPS, jank and memory with sparklines over recent samples. */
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
  const { styles, theme } = usePanelStyles();
  const samples = state.performance;
  const series = usePerfSeries(samples);
  // A replayed moment has the sample near it or none: an older one would pass
  // for the state at that moment.
  const latest: PerformanceSample | undefined = view
    ? (sample ?? undefined)
    : samples[samples.length - 1];
  const lastSample = samples[samples.length - 1];
  const fpsValues = samples.map((s) => s.jsFps).filter((f) => f > 0);
  const minFps = fpsValues.length ? Math.min(...fpsValues) : 0;
  const avgFps = fpsValues.length
    ? Math.round(fpsValues.reduce((a, b) => a + b, 0) / fpsValues.length)
    : 0;

  if (!latest && !(view && lastSample)) {
    return (
      <Text style={styles.empty}>
        {!view
          ? 'Waiting for samples…'
          : view.previous && view.total.performance === 0
            ? 'No performance samples in this saved session.'
            : !view.previous && !view.present.performance
              ? 'Performance capture is off.'
              : 'No performance samples before this moment.'}
      </Text>
    );
  }
  const show = (pick: (sample: PerformanceSample) => string): string =>
    latest ? pick(latest) : '—';

  return (
    <View>
      {t !== undefined && lastSample && !latest ? (
        <ReplayNote>
          {`No performance sample at this moment. Charts end ${formatSpan(t - lastSample.timestamp)} earlier.`}
        </ReplayNote>
      ) : null}
      <Chart
        label="JS FPS"
        value={show((s) => String(s.jsFps))}
        values={series.jsFps}
        color={latest ? fpsColor(theme, latest.jsFps) : theme.muted}
        max={60}
      />
      {series.cpuPercent.some((v) => v > 0) ? (
        <Chart
          label="CPU %"
          value={show((s) =>
            s.cpuPercent !== undefined ? `${s.cpuPercent}%` : 'n/a',
          )}
          values={series.cpuPercent}
          color={theme.accent}
        />
      ) : null}
      <Row label="JS FPS" value={show((s) => String(s.jsFps))} />
      <Row
        label="UI FPS"
        value={show((s) => (s.uiFps > 0 ? String(s.uiFps) : 'n/a'))}
      />
      <Row label="FPS min / avg" value={`${minFps} / ${avgFps}`} />
      <Row label="janky frames" value={show((s) => String(s.jankyFrames))} />
      <Row
        label="longest frame"
        value={show((s) => `${s.longestFrameMs} ms`)}
      />
      <Row
        label="CPU"
        value={show((s) =>
          s.cpuPercent !== undefined ? `${s.cpuPercent}%` : 'n/a',
        )}
      />
      <Row label="JS heap" value={show((s) => mb(s.jsHeapUsedMb))} />
      <Row label="RSS" value={show((s) => mb(s.usedMemoryMb))} />
    </View>
  );
}

export const PerformanceTab = memo(PerformanceTabBase);
