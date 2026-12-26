import { useMemo, useSyncExternalStore } from 'react';
import { AppInspector } from '../core';
import type {
  ParsedSession,
  PreviousSessionStatus,
} from '../modules/persistence';

const subscribe = (listener: () => void): (() => void) =>
  AppInspector.subscribePreviousSession(listener);
const getStatus = (): PreviousSessionStatus =>
  AppInspector.getPreviousSessionStatus();

/**
 * The previous run's saved session. The session is read only once the status
 * says it is ready: reading it earlier would parse it, and a parse changes the
 * status, which must not happen while rendering.
 */
export function usePreviousSession(): {
  status: PreviousSessionStatus;
  session: ParsedSession | null;
} {
  const status = useSyncExternalStore(subscribe, getStatus);
  const session = useMemo(
    () => (status === 'ready' ? AppInspector.getPreviousParsedSession() : null),
    [status],
  );
  return { status, session };
}
