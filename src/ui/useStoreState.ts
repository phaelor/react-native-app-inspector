import { useCallback, useRef, useSyncExternalStore } from 'react';
import { AppInspector } from '../core';
import type { InspectorState } from '../core';

const read = (): InspectorState => AppInspector.getStore().getState();

/**
 * The panel's subscription: like `useInspectorState`, but it reads the store,
 * so only what is on screen follows the live state.
 */
export function useStoreState(active: boolean): InspectorState {
  const held = useRef<InspectorState | null>(null);
  const subscribe = useCallback(
    (listener: () => void): (() => void) =>
      active ? AppInspector.getStore().subscribe(listener) : () => undefined,
    [active],
  );
  const snapshot = (): InspectorState => {
    if (active || held.current === null) {
      held.current = read();
    }
    return held.current;
  };
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
