import { memo, useState } from 'react';
import type { ReactElement } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';
import { themed } from './themed';

const LABEL_WIDTH = 24;
const STROKE = 2;
const INSET = 4;

const useStyles = themed((t) => ({
  grid: {
    position: 'absolute' as const,
    left: 0,
    right: LABEL_WIDTH,
    height: 1,
    backgroundColor: t.separator,
  },
  label: {
    position: 'absolute' as const,
    right: 0,
    color: t.secondary,
    fontSize: 11,
    lineHeight: 14,
  },
  line: { position: 'absolute' as const, height: STROKE, borderRadius: 1 },
  marker: {
    position: 'absolute' as const,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: t.warnText,
    backgroundColor: t.card,
  },
}));

function LineChartBase({
  data,
  height = 84,
  max,
  gridLines = [],
  markLowest,
  color,
  accessibilityLabel,
}: {
  data: readonly number[];
  height?: number;
  /** Top of the scale; defaults to the largest value or grid line. */
  max?: number;
  /** Values that get a labelled horizontal line. */
  gridLines?: readonly number[];
  markLowest?: boolean;
  color?: string;
  accessibilityLabel: string;
}): ReactElement {
  const { styles, theme } = useStyles();
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent): void =>
    setWidth(e.nativeEvent.layout.width);

  const top = Math.max(max ?? 0, ...gridLines, ...data, 1);
  const plot = width - (gridLines.length > 0 ? LABEL_WIDTH : 0);
  const y = (v: number): number =>
    INSET + (1 - Math.max(0, v) / top) * (height - INSET * 2);
  const x = (i: number): number =>
    data.length > 1 ? (i / (data.length - 1)) * plot : plot;
  const lowest = markLowest && data.length > 0 ? Math.min(...data) : null;
  const lowestAt = lowest === null ? -1 : data.indexOf(lowest);

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      onLayout={onLayout}
      style={{ height }}
    >
      {gridLines.map((value) => (
        <View key={value}>
          <View style={[styles.grid, { top: y(value) }]} />
          <Text style={[styles.label, { top: y(value) - 7 }]}>{value}</Text>
        </View>
      ))}
      {plot > 0
        ? data.slice(1).map((value, i) => {
            const x1 = x(i);
            const y1 = y(data[i]!);
            const x2 = x(i + 1);
            const y2 = y(value);
            const length = Math.hypot(x2 - x1, y2 - y1) + 1;
            return (
              // A segment is a bar centred on the midpoint, then rotated.
              <View
                key={i}
                style={[
                  styles.line,
                  {
                    backgroundColor: color ?? theme.primary,
                    width: length,
                    left: (x1 + x2 - length) / 2,
                    top: (y1 + y2 - STROKE) / 2,
                    transform: [
                      { rotate: `${Math.atan2(y2 - y1, x2 - x1)}rad` },
                    ],
                  },
                ]}
              />
            );
          })
        : null}
      {plot > 0 && lowestAt >= 0 ? (
        <View
          style={[
            styles.marker,
            { left: x(lowestAt) - 4.5, top: y(data[lowestAt]!) - 4.5 },
          ]}
        />
      ) : null}
    </View>
  );
}

/** A line chart built from rotated views. Pass a stable `data` array. */
export const LineChart = memo(LineChartBase);
