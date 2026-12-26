import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { FlatList } from 'react-native';
import type { ReplayView } from './view';

/**
 * Brings a list back to its top when the cursor puts another row there. Live
 * lists, and the switch between live and replay, keep the user's own scroll.
 */
export function useScrollToNewest<T>(
  view: ReplayView | undefined,
  topId: string | undefined,
  shared?: RefObject<FlatList<T> | null>,
): RefObject<FlatList<T> | null> {
  const own = useRef<FlatList<T>>(null);
  const list = shared ?? own;
  const shown = useRef({ view, topId });
  useEffect(() => {
    const before = shown.current;
    shown.current = { view, topId };
    if (view && before.view === view && before.topId !== topId) {
      list.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [view, topId, list]);
  return list;
}
