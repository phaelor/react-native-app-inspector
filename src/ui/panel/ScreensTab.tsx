import { memo, useMemo } from 'react';
import type { ReactElement } from 'react';
import type { InspectorState } from '../../core';
import type { ReplayView } from '../replay/view';
import { Card } from './Card';
import { EmptyState } from './EmptyState';
import { Footnote } from './Footnote';
import { ScreenDetail } from './ScreenDetail';
import { ScreenRow } from './ScreenRow';
import { SectionPage } from './SectionPage';
import { themed } from './themed';
import { useSelection, type SelectionProps } from './useSelection';

const useStyles = themed(() => ({
  list: { marginTop: 20, paddingHorizontal: 14 },
}));

/**
 * Per-screen performance profiles, lowest score first, each with its concrete
 * problems. Tap a screen to see why it's slow.
 */
function ScreensTabBase({
  state,
  view,
  selectedId,
  onSelect,
}: {
  state: InspectorState;
  view?: ReplayView;
} & SelectionProps): ReactElement {
  const { styles } = useStyles();
  const { screens } = state;
  const [selected, setSelected] = useSelection({ selectedId, onSelect }, (id) =>
    screens.some((s) => s.screen === id),
  );
  const sorted = useMemo(
    () => [...screens].sort((a, b) => a.score - b.score),
    [screens],
  );

  if (screens.length === 0) {
    return (
      <SectionPage title="Screens">
        <EmptyState
          message={
            view?.previous
              ? 'No screen profiles in this saved session.'
              : 'Navigate between screens to profile them — use createNavigationTracker(), <InspectorScreen>, or AppInspector.trackNavigation(name).'
          }
        />
      </SectionPage>
    );
  }

  const current = selected
    ? screens.find((s) => s.screen === selected)
    : undefined;
  if (current) {
    return <ScreenDetail profile={current} />;
  }

  return (
    <SectionPage
      title="Screens"
      subtitle={`${screens.length} profiled · slowest first`}
    >
      <Card style={styles.list}>
        {sorted.map((profile, i) => (
          <ScreenRow
            key={profile.screen}
            screen={profile.screen}
            score={profile.score}
            problems={profile.problems.length}
            loadMs={profile.loadTimeMs ?? profile.firstRenderMs}
            divided={i > 0}
            onSelect={setSelected}
          />
        ))}
      </Card>
      <Footnote>
        A score out of 100 combines load time, renders, frame rate, memory,
        network and taps.
      </Footnote>
    </SectionPage>
  );
}

export const ScreensTab = memo(ScreensTabBase);
