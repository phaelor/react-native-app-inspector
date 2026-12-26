import { useSyncExternalStore } from 'react';

export type Appearance = 'system' | 'light' | 'dark';

// In memory only: it lasts as long as the app process.
let appearance: Appearance = 'system';
const listeners = new Set<() => void>();

export function setAppearance(next: Appearance): void {
  if (next === appearance) {
    return;
  }
  appearance = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const read = (): Appearance => appearance;

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, read, read);
}
