import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { AppInspector } from '../../core';
import { themed } from './themed';

const useStyles = themed((t) => ({
  plain: {
    alignSelf: 'flex-start' as const,
    minHeight: 44,
    justifyContent: 'center' as const,
  },
  primary: {
    minHeight: 50,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingHorizontal: 16,
    marginTop: 16,
    backgroundColor: t.primary,
  },
  secondary: {
    flexGrow: 1,
    minHeight: 44,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingHorizontal: 16,
    backgroundColor: t.card,
  },
  plainText: { color: t.link, fontSize: 15 },
  primaryText: {
    color: t.primaryText,
    fontSize: 17,
    fontWeight: '600' as const,
  },
  secondaryText: { color: t.link, fontSize: 17 },
  good: { color: t.goodText },
  bad: { color: t.badText },
}));

/**
 * Small "Copy …" chip with transient "Copied ✓" / "Copy failed" feedback. Renders nothing
 * when no clipboard is available (no adapter and no RN fallback). `primary` and
 * `secondary` look like the buttons of the same name.
 */
export function CopyButton({
  label,
  getText,
  testID,
  variant = 'plain',
}: {
  label: string;
  getText: () => string;
  testID?: string;
  variant?: 'plain' | 'primary' | 'secondary';
}): ReactElement | null {
  const { styles } = useStyles();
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
      style={styles[variant]}
    >
      <Text
        style={[
          styles[`${variant}Text`],
          // A filled button keeps its own text colour to stay readable.
          variant !== 'primary' && result === 'copied' && styles.good,
          variant !== 'primary' && result === 'failed' && styles.bad,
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
