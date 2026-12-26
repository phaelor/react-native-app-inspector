export type ConsoleMethodName = 'log' | 'info' | 'debug' | 'warn' | 'error';

export type ConsoleSink = (method: ConsoleMethodName, args: unknown[]) => void;

type ConsoleFn = (...args: unknown[]) => void;

interface Subscription {
  methods: ReadonlySet<ConsoleMethodName>;
  sink: ConsoleSink;
}

/** One wrapper of one console method; a dead slot is a pass-through. */
interface Slot {
  original: ConsoleFn;
  wrapper: ConsoleFn;
  live: boolean;
}

const subscriptions = new Set<Subscription>();
const slots: Partial<Record<ConsoleMethodName, Slot>> = {};
/** Held only while sinks run, never while the original prints: a console call made by the original itself is still captured. */
let depth = 0;
let suppressed = 0;

function dispatch(method: ConsoleMethodName, args: unknown[]): void {
  depth++;
  try {
    for (const subscription of subscriptions) {
      if (!subscription.methods.has(method)) {
        continue;
      }
      try {
        subscription.sink(method, args);
      } catch {
        // A sink must never break the app's own console call.
      }
    }
  } finally {
    depth--;
  }
}

function install(method: ConsoleMethodName): void {
  const existing = slots[method];
  if (existing?.live) {
    return;
  }
  const original: ConsoleFn = console[method];
  const slot: Slot = {
    original,
    live: true,
    wrapper: (...args: unknown[]) => {
      if (slot.live && depth === 0 && suppressed === 0) {
        dispatch(method, args);
      }
      return original.apply(console, args);
    },
  };
  slots[method] = slot;
  console[method] = slot.wrapper;
}

function uninstall(method: ConsoleMethodName): void {
  const slot = slots[method];
  if (!slot?.live) {
    return;
  }
  slot.live = false;
  delete slots[method];
  // Someone wrapped the console after us: restoring would drop their wrapper,
  // so ours stays in the chain as a pass-through.
  if (console[method] === slot.wrapper) {
    console[method] = slot.original;
  }
}

/**
 * Subscribes `sink` to console calls of `methods`. All subscribers share one
 * wrapper per method, installed with the first subscriber and removed with the
 * last. The returned function unsubscribes and is safe to call twice.
 */
export function installConsoleSink(
  methods: readonly ConsoleMethodName[],
  sink: ConsoleSink,
): () => void {
  const subscription: Subscription = { methods: new Set(methods), sink };
  subscriptions.add(subscription);
  for (const method of subscription.methods) {
    install(method);
  }
  return () => {
    if (!subscriptions.delete(subscription)) {
      return;
    }
    for (const method of subscription.methods) {
      const stillUsed = [...subscriptions].some((other) =>
        other.methods.has(method),
      );
      if (!stillUsed) {
        uninstall(method);
      }
    }
  };
}

/** Keeps the inspector's own console output out of what it captures. */
export function withoutConsoleCapture<T>(fn: () => T): T {
  suppressed++;
  try {
    return fn();
  } finally {
    suppressed--;
  }
}
