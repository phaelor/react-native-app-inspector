import { memo } from 'react';
import type { ReactElement } from 'react';
import { Text, View } from 'react-native';
import type { InspectorState } from '../../core';
import { Row } from './Row';
import { usePanelStyles } from './styles';
import type { ReplayView } from '../replay/view';

/** Time-to-interactive and ordered startup / navigation marks. */
function StartupTabBase({
  state,
  view,
}: {
  state: InspectorState;
  view?: ReplayView;
}): ReactElement {
  const { styles } = usePanelStyles();
  const { startup } = state;
  if (view?.previous && !view.present.startup) {
    return (
      <Text style={styles.empty}>
        No startup timings in this saved session.
      </Text>
    );
  }
  return (
    <View>
      <Row
        label="time to interactive"
        value={
          startup.timeToInteractiveMs !== undefined
            ? `${startup.timeToInteractiveMs} ms`
            : 'not marked'
        }
      />
      {startup.marks.length === 0 ? (
        <Text style={styles.empty}>
          Call AppInspector.mark(name) to record timings.
        </Text>
      ) : (
        startup.marks.map((mark, i) => (
          <Row
            key={`${mark.name}-${i}`}
            label={mark.name}
            value={`${mark.sinceStartMs} ms`}
          />
        ))
      )}
    </View>
  );
}

export const StartupTab = memo(StartupTabBase);
