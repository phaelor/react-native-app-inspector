import { useCallback, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type {
  FlatList,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';

/** Scrolled further than this from the top, the list stops following. */
const HOLD_OFFSET = 48;

export interface HeldList<T> {
  /** Rows to render: frozen while the user is reading away from the top. */
  data: readonly T[];
  /** Newer rows waiting above the frozen ones. */
  pending: number;
  listRef: RefObject<FlatList<T> | null>;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  jumpToTop: () => void;
  /** Follow the newest rows again: the list was emptied or unmounted. */
  release: () => void;
}

/**
 * For a newest-first list: once scrolled away from the top, new rows stop
 * shifting the content and are only counted until the user returns. A change
 * of `scope` (filter, search) drops the freeze.
 */
export function useHeldList<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  scope: string,
): HeldList<T> {
  const [held, setHeld] = useState<{
    scope: string;
    items: readonly T[];
  } | null>(null);
  const latest = useRef(items);
  latest.current = items;
  const listRef = useRef<FlatList<T>>(null);

  const holding = held !== null && held.scope === scope ? held : null;

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const away = event.nativeEvent.contentOffset.y > HOLD_OFFSET;
      if (away && !holding) {
        setHeld({ scope, items: latest.current });
      } else if (!away && held) {
        setHeld(null);
      }
    },
    [holding, held, scope],
  );

  const jumpToTop = useCallback(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    setHeld(null);
  }, []);

  const release = useCallback(() => setHeld(null), []);

  let pending = 0;
  const head = holding?.items[0];
  if (holding && head !== undefined) {
    const headKey = keyOf(head);
    const index = items.findIndex((item) => keyOf(item) === headKey);
    pending = index === -1 ? items.length : index;
  }

  return {
    data: holding ? holding.items : items,
    pending,
    listRef,
    onScroll,
    jumpToTop,
    release,
  };
}
