import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { AppInspector } from '../../core';
import { usePanelStyles } from './styles';

/**
 * Small "Copy …" chip with transient "Copied ✓" / "Copy failed" feedback. Renders nothing
 * when no clipboard is available (no adapter and no RN fallback).
 */
export function CopyButton({
  label,
  getText,
  testID,
}: {
  label: string;
  getText: () => string;
  testID?: string;
}): ReactElement | null {
  const { styles, theme } = usePanelStyles();
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    },
    [],
  );

  if (!AppInspector.canCopy()) {
    return null;
  }

  const handlePress = (): void => {
    setResult(AppInspector.copyToClipboard(getText()) ? 'copied' : 'failed');
    if (timer.current) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => setResult(null), 1500);
  };

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={handlePress}
      style={styles.copyBtn}
    >
      <Text
        style={[
          styles.copyBtnText,
          result === 'copied' && { color: theme.good },
          result === 'failed' && { color: theme.bad },
        ]}
      >
        {result === 'copied'
          ? 'Copied ✓'
          : result === 'failed'
            ? 'Copy failed'
            : label}
      </Text>
    </TouchableOpacity>
  );
}
