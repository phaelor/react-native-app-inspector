export interface PublisherTimers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

// Read at call time so fake timers installed later are honoured.
const globalTimers: PublisherTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Turns a burst of "something changed" signals into one publish per
 * interval, so a high-rate feed costs one store update per tick instead of
 * one per event. `flush` publishes now (app going to background, stop).
 */
export interface CoalescingPublisher {
  schedule(): void;
  /** Publish immediately, cancelling the pending tick. */
  flush(): void;
  /** Cancel the pending tick; later `schedule` calls do nothing. */
  dispose(): void;
}

export function createCoalescingPublisher(
  publish: (forced: boolean) => void,
  intervalMs: number,
  timers: PublisherTimers = globalTimers,
): CoalescingPublisher {
  let handle: unknown = null;
  let disposed = false;

  const cancel = (): void => {
    if (handle !== null) {
      timers.clear(handle);
      handle = null;
    }
  };

  return {
    schedule() {
      if (disposed || handle !== null) {
        return;
      }
      handle = timers.set(() => {
        handle = null;
        publish(false);
      }, intervalMs);
    },
    flush() {
      if (disposed) {
        return;
      }
      cancel();
      publish(true);
    },
    dispose() {
      disposed = true;
      cancel();
    },
  };
}
