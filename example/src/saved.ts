import {useSyncExternalStore} from 'react';
import {AppInspector} from 'react-native-app-inspector';
import {mmkv} from './storages';

const KEY = 'savedProducts';

function read(): ReadonlySet<number> {
  try {
    const parsed: unknown = JSON.parse(mmkv.getString(KEY) ?? '[]');
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is number => typeof id === 'number')
        : [],
    );
  } catch {
    return new Set();
  }
}

let saved = read();
const listeners = new Set<() => void>();

// Re-read on any write to the key, so an edit made in the inspector's
// Storage tab shows up in the app immediately.
mmkv.addOnValueChangedListener(key => {
  if (key === KEY) {
    saved = read();
    listeners.forEach(notify => notify());
  }
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function toggleSaved(id: number, title: string): void {
  const next = new Set(saved);
  const nowSaved = !next.delete(id);
  if (nowSaved) {
    next.add(id);
  }
  mmkv.set(KEY, JSON.stringify([...next]));
  AppInspector.trackAction(nowSaved ? 'product.saved' : 'product.unsaved', {
    id,
    title,
  });
}

export function useIsSaved(id: number): boolean {
  return useSyncExternalStore(subscribe, () => saved.has(id));
}

export function useSavedCount(): number {
  return useSyncExternalStore(subscribe, () => saved.size);
}
