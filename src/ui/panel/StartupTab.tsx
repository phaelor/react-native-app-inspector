import { memo } from 'react';
import type { ReactElement } from 'react';
import { Text, View } from 'react-native';
import type { InspectorState } from '../../core';
import type { StartupMark } from '../../core/types';
import type { ReplayView } from '../replay/view';
import { Card } from './Card';
import { DetailRows } from './DetailRows';
import { formatDuration } from './duration';
import { EmptyState } from './EmptyState';
import { Footnote } from './Footnote';
import { SectionHeader } from './SectionHeader';
import { SectionPage } from './SectionPage';
import { themed } from './themed';

const useStyles = themed((t) => ({
  card: { borderRadius: 16, padding: 16, marginTop: 16 },
  title: { color: t.label, fontSize: 15, fontWeight: '600' as const },
  reading: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    gap: 6,
    marginTop: 6,
  },
  big: {
    color: t.label,
    fontSize: 40,
    lineHeight: 44,
    fontWeight: '700' as const,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums' as const],
  },
  unit: { color: t.secondary, fontSize: 17 },
}));

const Marks = memo(function Marks({
  marks,
  tti,
}: {
  marks: readonly StartupMark[];
  tti?: number;
}): ReactElement {
  if (marks.length === 0) {
    return (
      <EmptyState message="Call AppInspector.mark(name) to record timings." />
    );
  }
  return (
    <>
      <SectionHeader>Marks, since launch</SectionHeader>
      <DetailRows
        rows={marks.map((mark) => ({
          label: mark.name,
          value: formatDuration(mark.sinceStartMs),
          tone: mark.sinceStartMs === tti ? 'default' : 'secondary',
        }))}
      />
      <Footnote>Add your own with AppInspector.mark(name).</Footnote>
    </>
  );
});

/** Time-to-interactive and ordered startup / navigation marks. */
function StartupTabBase({
  state,
  view,
}: {
  state: InspectorState;
  view?: ReplayView;
}): ReactElement {
  const { styles } = useStyles();
  const { startup } = state;
  if (view?.previous && !view.present.startup) {
    return (
      <SectionPage title="Startup">
        <EmptyState message="No startup timings in this saved session." />
      </SectionPage>
    );
  }
  const tti = startup.timeToInteractiveMs;
  return (
    <SectionPage
      title="Startup"
      subtitle={
        view?.previous
          ? 'Cold start of the previous session'
          : 'Cold start of this session'
      }
    >
      <Card style={styles.card}>
        <Text style={styles.title}>Time to interactive</Text>
        <View style={styles.reading}>
          {tti === undefined ? (
            <Text style={styles.unit}>Not marked</Text>
          ) : (
            <>
              <Text style={styles.big}>
                {tti < 1000 ? String(tti) : (tti / 1000).toFixed(2)}
              </Text>
              <Text style={styles.unit}>{tti < 1000 ? 'ms' : 'seconds'}</Text>
            </>
          )}
        </View>
      </Card>
      <Marks marks={startup.marks} tti={tti} />
    </SectionPage>
  );
}

export const StartupTab = memo(StartupTabBase);
