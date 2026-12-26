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
  /** Freeze at the top too: a row was opened for reading. */
  pin: () => void;
  /** Undo `pin`, unless the user has scrolled away since. */
  unpin: () => void;
  /** Follow the newest rows again: the list was emptied or unmounted. */
  release: () => void;
}

/**
 * For a newest-first list: once scrolled away from the top, new rows stop
 * shifting the content and are only counted until the user returns. A change
 * of `scope` (filter, search) drops the freeze. `headerHeight` is what the
 * list shows above its first row.
 */
export function useHeldList<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  scope: string,
  headerHeight = 0,
): HeldList<T> {
  const [held, setHeld] = useState<{
    scope: string;
    items: readonly T[];
    pinned: boolean;
  } | null>(null);
  const latest = useRef(items);
  latest.current = items;
  const listRef = useRef<FlatList<T>>(null);

  const holding = held !== null && held.scope === scope ? held : null;

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const away =
        event.nativeEvent.contentOffset.y > headerHeight + HOLD_OFFSET;
      if (away && !holding) {
        // An empty snapshot would hide every row that comes next.
        if (latest.current.length > 0) {
          setHeld({ scope, items: latest.current, pinned: false });
        }
      } else if (away && holding?.pinned) {
        setHeld({ ...holding, pinned: false });
      } else if (!away && held && !holding?.pinned) {
        setHeld(null);
      }
    },
    [holding, held, scope, headerHeight],
  );

  const pin = useCallback(() => {
    if (!holding) {
      setHeld({ scope, items: latest.current, pinned: true });
    }
  }, [holding, scope]);

  const unpin = useCallback(
    () => setHeld((current) => (current?.pinned ? null : current)),
    [],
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
    pin,
    unpin,
    release,
  };
}
