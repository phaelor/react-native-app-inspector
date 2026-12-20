// The inspector's own work (serialising and saving the session) can cost a
// frame or two. Anything that reports problems to the host asks `isQuiet()`
// first, so the inspector never reports itself.
let quietUntil = 0;

export function markQuiet(forMs: number, now: number = Date.now()): void {
  quietUntil = Math.max(quietUntil, now + forMs);
}

export function isQuiet(now: number = Date.now()): boolean {
  return now < quietUntil;
}

export function resetQuiet(): void {
  quietUntil = 0;
}
