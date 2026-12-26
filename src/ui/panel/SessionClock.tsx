import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { markInspectorUiRender } from '../uiRenderMark';
import { themed } from './themed';

const useStyles = themed((t) => ({
  subtitle: {
    color: t.secondary,
    fontSize: 15,
    lineHeight: 20,
    marginTop: 2,
    fontVariant: ['tabular-nums' as const],
  },
}));

export function formatSpan(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) {
    return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }
  return minutes > 0 ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
}

/** The hub's subtitle. Ticks by itself unless `end` pins the moment. */
export function SessionClock({
  start,
  end,
  screen,
}: {
  start: number;
  end?: number;
  screen?: string;
}): ReactElement {
  const { styles } = useStyles();
  markInspectorUiRender();
  const [now, setNow] = useState(Date.now);
  const ticking = end === undefined;
  useEffect(() => {
    if (!ticking) {
      return undefined;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return (
    <Text testID="inspector-hub-subtitle" style={styles.subtitle}>
      {`Session ${formatSpan((end ?? now) - start)}${screen ? ` · on ${screen}` : ''}`}
    </Text>
  );
}
