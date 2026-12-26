import type { ReactElement } from 'react';
import { View, type ViewStyle } from 'react-native';

export type IconName =
  | 'timeline'
  | 'network'
  | 'logs'
  | 'taps'
  | 'push'
  | 'performance'
  | 'screens'
  | 'startup'
  | 'storage'
  | 'settings'
  | 'share'
  | 'search';

// [left, top, width, height, radius, filled?, rotate?] on a 20 pt grid.
type Part = [number, number, number, number, number, boolean?, string?];

const PARTS: Record<IconName, readonly Part[]> = {
  timeline: [
    [2, 3, 3, 3, 2, true],
    [7, 4, 11, 1.6, 1, true],
    [2, 9, 3, 3, 2, true],
    [7, 10, 11, 1.6, 1, true],
    [2, 15, 3, 3, 2, true],
    [7, 16, 8, 1.6, 1, true],
  ],
  network: [
    [2, 2, 16, 16, 8],
    [6.5, 2, 7, 16, 4],
    [2.5, 9.2, 15, 1.6, 0, true],
  ],
  logs: [
    [2, 3, 16, 14, 3],
    [5, 7, 4, 1.6, 1, true, '35deg'],
    [5, 9.6, 4, 1.6, 1, true, '-35deg'],
    [10, 12, 5, 1.6, 1, true],
  ],
  taps: [
    [3, 3, 14, 14, 7],
    [7.5, 7.5, 5, 5, 3, true],
  ],
  push: [
    [5, 3, 10, 12, 5],
    [3, 13.5, 14, 1.6, 1, true],
    [8, 16.5, 4, 2, 1, true],
  ],
  performance: [
    [2, 11, 3.5, 7, 1, true],
    [8.25, 3, 3.5, 15, 1, true],
    [14.5, 8, 3.5, 10, 1, true],
  ],
  screens: [
    [5, 2, 10, 16, 3],
    [8, 14.5, 4, 1.6, 1, true],
  ],
  startup: [
    [2, 2, 16, 16, 8],
    [9.2, 5.5, 1.6, 6, 1, true],
    [9.2, 10, 5, 1.6, 1, true],
  ],
  storage: [
    [3, 2, 14, 5, 3],
    [3, 7.5, 14, 5, 3],
    [3, 13, 14, 5, 3],
  ],
  settings: [
    [2, 5, 16, 1.6, 1, true],
    [11, 3, 5.5, 5.5, 3, true],
    [2, 13.4, 16, 1.6, 1, true],
    [4, 11.4, 5.5, 5.5, 3, true],
  ],
  share: [
    [3, 8, 14, 10, 2.5],
    [9.2, 2, 1.6, 11, 1, true],
    [6.3, 4, 4.5, 1.6, 1, true, '-45deg'],
    [9.2, 4, 4.5, 1.6, 1, true, '45deg'],
  ],
  search: [
    [2, 2, 12, 12, 6],
    [11.5, 14, 7, 1.8, 1, true, '45deg'],
  ],
};

export function LineIcon({
  name,
  color,
  size = 20,
}: {
  name: IconName;
  color: string;
  size?: number;
}): ReactElement {
  const k = size / 20;
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {PARTS[name].map(([x, y, w, h, r, filled, rotate], i) => {
        const style: ViewStyle = {
          position: 'absolute',
          left: x * k,
          top: y * k,
          width: w * k,
          height: h * k,
          borderRadius: r * k,
          ...(filled
            ? { backgroundColor: color }
            : { borderWidth: 1.6 * k, borderColor: color }),
          ...(rotate ? { transform: [{ rotate }] } : null),
        };
        return <View key={i} style={style} />;
      })}
    </View>
  );
}
