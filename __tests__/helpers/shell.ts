import { fireEvent, screen } from '@testing-library/react-native';
import type { SectionKey } from '../../src/ui/panel/navigation';

/** One step back in the inspector's stack. */
export function goBack(): void {
  fireEvent.press(screen.getByTestId('inspector-nav-back'));
}

/** Go to the hub, then open a section from its row. */
export function openSection(section: SectionKey): void {
  while (screen.queryByTestId('inspector-nav-back')) {
    goBack();
  }
  fireEvent.press(screen.getByTestId(`inspector-hub-${section}`));
}

/** Flip "Live updates" on the Settings screen. */
export function toggleLive(): void {
  const live = screen.getByTestId('inspector-live-switch');
  fireEvent(live, 'valueChange', !live.props.value);
}

/**
 * The rendered tree as text. Covered screens keep their lists mounted, and
 * list props hold elements whose owner fibers are circular.
 */
export function renderedText(): string {
  return JSON.stringify(screen.toJSON(), (key, value: unknown) =>
    key === '_owner' ? undefined : value,
  );
}
