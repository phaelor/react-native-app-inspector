// The inspector's own work (serialising and saving the session) can cost a
// frame or two. Anything that reports problems to the host asks `isQuiet()`
// first, so the inspector never reports itself.
let quietUntil = 0;
// The longest window ever requested. `quietUntil` is an absolute wall-clock
// value, so after the clock steps back it is further ahead than any window
// could be; that is how a stale mark is told apart and ignored.
let longestMs = 0;

export function markQuiet(forMs: number, now: number = Date.now()): void {
  longestMs = Math.max(longestMs, forMs);
  quietUntil =
    quietUntil - now > longestMs
      ? now + forMs
      : Math.max(quietUntil, now + forMs);
}

export function isQuiet(now: number = Date.now()): boolean {
  return now < quietUntil && quietUntil - now <= longestMs;
}

export function resetQuiet(): void {
  quietUntil = 0;
  longestMs = 0;
}
