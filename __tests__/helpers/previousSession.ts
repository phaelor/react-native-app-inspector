import { AppInspector } from '../../src/core';
import type { PersistenceAdapter } from '../../src/core/types';
import type { SessionInput } from '../../src/modules/persistence';
import { serializeSession } from '../../src/modules/persistence/format';

const KEY = '@app-inspector/last-session';

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

/**
 * Starts the controller over a storage that already holds a session of an
 * earlier run, and waits until the load has settled. Pair with
 * {@link resetController} in `afterEach`.
 */
export async function seedPreviousSession(
  input: Omit<SessionInput, 'session'>,
  meta: { savedAt?: number; reason?: 'fatal' | 'background' } = {},
): Promise<void> {
  const store = new Map<string, string>([
    [
      KEY,
      serializeSession(
        { session: 'previous-run', ...input },
        { savedAt: meta.savedAt ?? Date.now(), reason: meta.reason ?? 'fatal' },
      ),
    ],
  ]);
  const adapter: PersistenceAdapter = {
    getItem: (k) => Promise.resolve(store.get(k) ?? null),
    setItem: (k, v) => {
      store.set(k, v);
      return Promise.resolve();
    },
    removeItem: (k) => {
      store.delete(k);
      return Promise.resolve();
    },
  };
  AppInspector.configure({ storage: adapter });
  AppInspector.start();
  await flush();
  // Parsing is deferred; asking for the session settles the status.
  AppInspector.getPreviousParsedSession();
}

export function resetController(): void {
  AppInspector.stop();
  AppInspector.configure();
  AppInspector.clear();
}
