/**
 * The shape React Native's `WebSocket` has: `send` on its own prototype,
 * `dispatchEvent` inherited. Each call makes new classes, so a patched
 * prototype never reaches another test.
 */
export function makeSocketClass() {
  class Target {
    listener: ((event: { type?: unknown }) => void) | null = null;
    dispatched: unknown[] = [];

    dispatchEvent(event: unknown): boolean {
      this.dispatched.push(event);
      this.listener?.(event as { type?: unknown });
      return true;
    }
  }

  return class FakeSocket extends Target {
    readyState = 0;
    sent: unknown[] = [];

    constructor(readonly url: string) {
      super();
    }

    send(data: unknown): void {
      if (this.readyState === 0) {
        throw new Error('INVALID_STATE_ERR');
      }
      this.sent.push(data);
    }

    open(): void {
      this.readyState = 1;
      this.dispatchEvent({ type: 'open' });
    }

    receive(data: unknown): void {
      this.dispatchEvent({ type: 'message', data });
    }

    /** A failed connection: React Native dispatches `error`, then `close`. */
    fail(reason: string): void {
      this.readyState = 3;
      this.dispatchEvent({ type: 'error' });
      this.dispatchEvent({ type: 'close', code: 1006, reason });
    }

    finish(code: number, reason = ''): void {
      this.readyState = 3;
      this.dispatchEvent({ type: 'close', code, reason });
    }
  };
}

export type FakeSocketClass = ReturnType<typeof makeSocketClass>;
