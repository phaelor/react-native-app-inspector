import { AccessibilityInfo } from 'react-native';

/** Speaks through the screen reader; the method is missing in some hosts. */
export function announce(message: string): void {
  if (typeof AccessibilityInfo?.announceForAccessibility === 'function') {
    AccessibilityInfo.announceForAccessibility(message);
  }
}
