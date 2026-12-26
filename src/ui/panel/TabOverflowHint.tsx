import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentRef, ReactElement } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';
import { usePanelStyles } from './styles';

const EDGE_SLACK = 4;
const REVEAL_MARGIN = 24;

export function overflowEdges(
  offset: number,
  viewport: number,
  content: number,
): { start: boolean; end: boolean } {
  if (viewport <= 0 || content <= viewport + EDGE_SLACK) {
    return { start: false, end: false };
  }
  return {
    start: offset > EDGE_SLACK,
    end: offset + viewport < content - EDGE_SLACK,
  };
}

/** Scroll position that brings an item fully into view, or null if it already is. */
export function revealOffset(
  offset: number,
  viewport: number,
  item: { x: number; width: number },
): number | null {
  if (viewport <= 0) {
    return null;
  }
  if (item.x < offset) {
    return Math.max(0, item.x - REVEAL_MARGIN);
  }
  if (item.x + item.width > offset + viewport) {
    return item.x + item.width - viewport + REVEAL_MARGIN;
  }
  return null;
}

/**
 * Tracks which edges of a horizontal tab strip have more tabs behind them.
 * While not `visible` the strip is unmounted and comes back scrolled to 0.
 */
export function useTabOverflow(selected: string, visible: boolean) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const items = useRef(new Map<string, { x: number; width: number }>());
  const metrics = useRef({ offset: 0, viewport: 0, content: 0 });
  const [edges, setEdges] = useState({ start: false, end: false });

  const update = useCallback(() => {
    const { offset, viewport, content } = metrics.current;
    const next = overflowEdges(offset, viewport, content);
    setEdges((prev) =>
      prev.start === next.start && prev.end === next.end ? prev : next,
    );
  }, []);

  const reveal = useCallback((key: string) => {
    const item = items.current.get(key);
    if (!item) {
      return;
    }
    const target = revealOffset(
      metrics.current.offset,
      metrics.current.viewport,
      item,
    );
    if (target !== null) {
      scrollRef.current?.scrollTo({ x: target, animated: true });
    }
  }, []);

  useEffect(() => {
    reveal(selected);
  }, [selected, reveal]);

  useEffect(() => {
    if (!visible) {
      items.current.clear();
      metrics.current = { offset: 0, viewport: 0, content: 0 };
      update();
    }
  }, [visible, update]);

  return {
    scrollRef,
    edges,
    onLayout: (event: LayoutChangeEvent) => {
      metrics.current.viewport = event.nativeEvent.layout.width;
      update();
      reveal(selected);
    },
    onContentSizeChange: (width: number) => {
      metrics.current.content = width;
      update();
    },
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      metrics.current.offset = event.nativeEvent.contentOffset.x;
      update();
    },
    onItemLayout: (key: string) => (event: LayoutChangeEvent) => {
      const { x, width } = event.nativeEvent.layout;
      const first = !items.current.has(key);
      items.current.set(key, { x, width });
      // A count badge resizing the tab must not undo the user's own scroll.
      if (first && key === selected) {
        reveal(key);
      }
    },
  };
}

/** Fade and chevron over the edge of a scroll strip that has more behind it. */
export function TabOverflowHint({
  edge,
}: {
  edge: 'start' | 'end';
}): ReactElement {
  const { styles } = usePanelStyles();
  return (
    <View
      pointerEvents="none"
      testID={`inspector-tabs-more-${edge}`}
      style={[
        styles.tabOverflow,
        edge === 'start' ? styles.tabOverflowStart : styles.tabOverflowEnd,
      ]}
    >
      <Text style={styles.tabOverflowText}>{edge === 'start' ? '‹' : '›'}</Text>
    </View>
  );
}
