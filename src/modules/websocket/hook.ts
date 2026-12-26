export interface SocketSink {
  /** Every event the socket dispatches, before its listeners run. */
  event(socket: object, event: unknown): void;
  /** A message `send` accepted. */
  send(socket: object, data: unknown): void;
}

type Method = (this: object, ...args: unknown[]) => unknown;

function isMethod(value: unknown): value is Method {
  return typeof value === 'function';
}

/** Puts `wrapper` on the prototype; returns how to take it off again. */
function replace(prototype: object, name: string, wrapper: Method): () => void {
  const own = Object.getOwnPropertyDescriptor(prototype, name);
  Object.defineProperty(prototype, name, {
    value: wrapper,
    writable: true,
    enumerable: own?.enumerable ?? false,
    configurable: true,
  });
  return () => {
    // Someone wrapped the method after us: theirs stays, ours passes through.
    if (Object.getOwnPropertyDescriptor(prototype, name)?.value !== wrapper) {
      return;
    }
    if (own) {
      Object.defineProperty(prototype, name, own);
    } else {
      Reflect.deleteProperty(prototype, name);
    }
  };
}

/**
 * Observes every socket of the class through `send` and `dispatchEvent`.
 * All or nothing: `null`, with the prototype untouched, when the class does not
 * have the expected shape.
 */
export function installSocketHook(
  socketClass: unknown,
  sink: SocketSink,
): (() => void) | null {
  if (typeof socketClass !== 'function') {
    return null;
  }
  const prototype = (socketClass as { prototype?: unknown }).prototype;
  if (typeof prototype !== 'object' || prototype === null) {
    return null;
  }
  const { send, dispatchEvent } = prototype as {
    send?: unknown;
    dispatchEvent?: unknown;
  };
  if (!isMethod(send) || !isMethod(dispatchEvent)) {
    return null;
  }

  let live = true;
  const observe = (record: () => void): void => {
    if (!live) {
      return;
    }
    try {
      record();
    } catch {
      // Recording must never reach the app's socket.
    }
  };
  const restores: Array<() => void> = [];
  const restore = (): void => {
    live = false;
    for (const undo of restores.splice(0)) {
      undo();
    }
  };

  try {
    restores.push(
      replace(prototype, 'dispatchEvent', function (...args) {
        observe(() => sink.event(this, args[0]));
        return dispatchEvent.apply(this, args);
      }),
    );
    restores.push(
      replace(prototype, 'send', function (...args) {
        const result = send.apply(this, args);
        observe(() => sink.send(this, args[0]));
        return result;
      }),
    );
  } catch {
    restore();
    return null;
  }
  return restore;
}
