import type { SocketLogEntry } from '../../core/types';

/**
 * The given connections as they stood at `at`: closed later is still open, and
 * later frames are left out. Only final counts are known, so the totals stay.
 * Entries that did not change keep their identity, as does the list.
 */
export function socketsAsOf(
  sockets: readonly SocketLogEntry[],
  at: number,
): readonly SocketLogEntry[] {
  let changed = false;
  const then = sockets.map((socket) => {
    const closesLater = socket.closedAt !== undefined && socket.closedAt > at;
    const hasLaterFrames = socket.frames.some((frame) => frame.timestamp > at);
    if (!closesLater && !hasLaterFrames) {
      return socket;
    }
    changed = true;
    const entry: SocketLogEntry = {
      ...socket,
      frames: hasLaterFrames
        ? socket.frames.filter((frame) => frame.timestamp <= at)
        : socket.frames,
    };
    if (closesLater) {
      entry.state = 'open';
      delete entry.closedAt;
      delete entry.closeCode;
      delete entry.closeReason;
    }
    return entry;
  });
  return changed ? then : sockets;
}
