import type { ReactElement } from 'react';
import { View } from 'react-native';

/** A chevron drawn from two borders of a rotated square. */
export function Chevron({
  color,
  direction = 'right',
  size = 8,
  thickness = 2,
}: {
  color: string;
  direction?: 'left' | 'right';
  size?: number;
  thickness?: number;
}): ReactElement {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderTopWidth: thickness,
        borderRightWidth: thickness,
        borderColor: color,
        transform: [{ rotate: direction === 'right' ? '45deg' : '-135deg' }],
      }}
    />
  );
}
