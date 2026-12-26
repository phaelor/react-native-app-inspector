import { useMemo } from 'react';
import type { ReactElement } from 'react';
import { View } from 'react-native';
import type { InspectorState } from '../../core';
import type { NetworkLogEntry } from '../../core/types';
import type { ReplayView } from '../replay/view';
import { NetworkTab } from './NetworkTab';
import { SegmentSwitch } from './SegmentSwitch';
import { SocketsView } from './SocketsView';
import { themed } from './themed';
import type { SelectionProps } from './useSelection';

const useStyles = themed(() => ({ fill: { flex: 1 } }));

export type NetworkSegment = 'requests' | 'sockets';

const SEGMENTS: ReadonlyArray<{ key: NetworkSegment; label: string }> = [
  { key: 'requests', label: 'Requests' },
  { key: 'sockets', label: 'Sockets' },
];

/** The Network tab: HTTP requests or WebSocket connections. */
export function NetworkSection({
  state,
  search,
  onSearchChange,
  view,
  pending,
  t,
  segment,
  onSegmentChange,
  ...selection
}: {
  state: InspectorState;
  search: string;
  onSearchChange?: (text: string) => void;
  view?: ReplayView;
  /** Requests in flight at the shown moment `t`. */
  pending?: readonly NetworkLogEntry[];
  t?: number;
  segment: NetworkSegment;
  onSegmentChange: (segment: NetworkSegment) => void;
} & SelectionProps): ReactElement {
  const { styles } = useStyles();
  const inDetail = Boolean(selection.selectedId);
  // Stable, so the memoized list is not re-rendered by a cursor move.
  const switcher = useMemo(
    () =>
      inDetail ? null : (
        <SegmentSwitch
          segments={SEGMENTS}
          value={segment}
          onChange={onSegmentChange}
          testID="inspector-network-segment"
        />
      ),
    [inDetail, segment, onSegmentChange],
  );
  return (
    <View style={styles.fill}>
      {segment === 'sockets' ? (
        <SocketsView
          state={state}
          search={search}
          onSearchChange={onSearchChange}
          view={view}
          switcher={switcher}
          {...selection}
        />
      ) : (
        <NetworkTab
          state={state}
          search={search}
          onSearchChange={onSearchChange}
          view={view}
          pending={pending}
          t={t}
          switcher={switcher}
          {...selection}
        />
      )}
    </View>
  );
}
