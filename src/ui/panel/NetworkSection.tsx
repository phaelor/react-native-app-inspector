import type { ReactElement } from 'react';
import { View } from 'react-native';
import type { InspectorState } from '../../core';
import type { NetworkLogEntry } from '../../core/types';
import type { ReplayView } from '../replay/view';
import { NetworkTab } from './NetworkTab';
import { SegmentSwitch } from './SegmentSwitch';
import { SocketsView } from './SocketsView';
import { usePanelStyles } from './styles';
import type { SelectionProps } from './useSelection';

export type NetworkSegment = 'requests' | 'sockets';

const SEGMENTS: ReadonlyArray<{ key: NetworkSegment; label: string }> = [
  { key: 'requests', label: 'Requests' },
  { key: 'sockets', label: 'Sockets' },
];

/** The Network tab: HTTP requests or WebSocket connections. */
export function NetworkSection({
  state,
  search,
  view,
  pending,
  t,
  segment,
  onSegmentChange,
  ...selection
}: {
  state: InspectorState;
  search: string;
  view?: ReplayView;
  /** Requests in flight at the shown moment `t`. */
  pending?: readonly NetworkLogEntry[];
  t?: number;
  segment: NetworkSegment;
  onSegmentChange: (segment: NetworkSegment) => void;
} & SelectionProps): ReactElement {
  const { styles } = usePanelStyles();
  return (
    <View style={styles.bodyFill}>
      {selection.selectedId ? null : (
        <View style={styles.body}>
          <SegmentSwitch
            segments={SEGMENTS}
            value={segment}
            onChange={onSegmentChange}
            testID="inspector-network-segment"
          />
        </View>
      )}
      {segment === 'sockets' ? (
        <SocketsView state={state} search={search} view={view} {...selection} />
      ) : (
        <NetworkTab
          state={state}
          search={search}
          view={view}
          pending={pending}
          t={t}
          {...selection}
        />
      )}
    </View>
  );
}
