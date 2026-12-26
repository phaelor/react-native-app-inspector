import type { SocketFrame, SocketLogEntry } from '../../core/types';
import {
  createCoalescingPublisher,
  type CoalescingPublisher,
  type PublisherTimers,
} from '../../core/publisher';
import { uid } from '../../core/uid';
import { redactUrlLike } from '../network/redact';
import { isDevSocket, type DevSocketContext } from './devSockets';
import {
  MAX_PARSED_CHARS,
  describeFrame,
  scrubReason,
  utf8Length,
  type FrameContent,
} from './frameText';
import { installSocketHook } from './hook';

export const MAX_SOCKETS = 50;
/** The first frames of a connection are kept whatever follows: the handshake. */
export const HEAD_FRAMES = 20;
export const TAIL_FRAMES = 180;
export const MAX_FRAMES = 1000;
/** Newest frames a connection may hold between two publishes. */
export const PENDING_FRAMES = 64;
/** Latest frames of a connection that the overall cap takes last. */
const GUARDED_TAIL_FRAMES = 20;
const PUBLISH_INTERVAL_MS = 250;

export type SocketLifecycle = 'open' | 'close' | 'error';

/** The host pieces capture needs, read when it starts and not before. */
export interface SocketEnvironment {
  getWebSocket(): unknown;
  getDevContext(): DevSocketContext;
}

export interface SocketLoggerOptions {
  /** Every connection, oldest first; unchanged ones are the same objects. */
  onEntries: (sockets: SocketLogEntry[]) => void;
  /** `url` is redacted and has no query. */
  onLifecycle?: (kind: SocketLifecycle, url: string) => void;
  now?: () => number;
  timers?: PublisherTimers;
}

interface Kept {
  /** Capture order across connections. */
  order: number;
  frame: SocketFrame;
}

/** A text message awaiting its preview. `raw` must never leave the logger. */
interface Unread {
  order: number;
  stamp: Pick<SocketFrame, 'seq' | 'timestamp' | 'direction'>;
  raw: string;
  first: boolean;
}

type Meta = Omit<SocketLogEntry, 'frames' | 'dropped'>;

interface Connection {
  meta: Meta;
  head: Kept[];
  /** Frames ever put in `head`, which the overall cap may have thinned since. */
  headCount: number;
  tail: Kept[];
  pending: Array<Kept | Unread>;
  seenText: { in: boolean; out: boolean };
  /** Last published form; `null` once something changed. */
  entry: SocketLogEntry | null;
  /** Held while the socket may still close unheard: across a stop. */
  socket: object | null;
  /** Pushed out of the list; it is not published again. */
  evicted: boolean;
}

const CLOSING = 2;

function isClosed(socket: object): boolean {
  try {
    const { readyState } = socket as { readyState?: unknown };
    return typeof readyState === 'number' && readyState >= CLOSING;
  } catch {
    return false;
  }
}

/** `publish` runs from a bare timer, so a throw here would reach the app. */
function readUnread({ order, stamp, raw, first }: Unread): Kept {
  let content: FrameContent | null = null;
  try {
    content = describeFrame(raw, first);
  } catch {
    // The frame is kept without its text.
  }
  return {
    order,
    frame: {
      ...stamp,
      ...(content ?? { kind: 'text', bytes: utf8Length(raw) }),
    },
  };
}

export class SocketLogger {
  private readonly options: SocketLoggerOptions;
  private readonly now: () => number;
  private publisher: CoalescingPublisher | null = null;
  private uninstall: (() => void) | null = null;
  private context: DevSocketContext = { scriptUrl: undefined };
  // `null` marks a socket that is not recorded.
  private connections = new WeakMap<object, Connection | null>();
  private listed: Connection[] = [];
  private listChanged = false;
  private order = 0;
  private captureBodies = true;

  constructor(options: SocketLoggerOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  /**
   * `false` when the host's `WebSocket` cannot be observed. Without
   * `captureBodies` frames keep their size and kind, not their text.
   */
  start(environment: SocketEnvironment, captureBodies = true): boolean {
    if (this.uninstall) {
      return true;
    }
    this.captureBodies = captureBodies;
    try {
      this.context = environment.getDevContext();
    } catch {
      this.context = { scriptUrl: undefined };
    }
    let socketClass: unknown;
    try {
      socketClass = environment.getWebSocket();
    } catch {
      return false;
    }
    const uninstall = installSocketHook(socketClass, {
      event: (socket, event) => this.captureEvent(socket, event),
      send: (socket, data) => this.captureSend(socket, data),
    });
    if (!uninstall) {
      return false;
    }
    this.uninstall = uninstall;
    this.publisher = createCoalescingPublisher(
      () => this.publish(),
      PUBLISH_INTERVAL_MS,
      this.options.timers,
    );
    this.settleClosed();
    return true;
  }

  /** Publishes what is pending, then stops capturing. */
  stop(): void {
    if (!this.uninstall) {
      return;
    }
    const uninstall = this.uninstall;
    this.uninstall = null;
    try {
      this.publisher?.flush();
    } finally {
      this.publisher?.dispose();
      this.publisher = null;
      uninstall();
    }
  }

  flush(): void {
    this.publisher?.flush();
  }

  /** Forgets every connection; one still open comes back with its next frame. */
  clear(): void {
    this.connections = new WeakMap();
    this.listed = [];
    this.listChanged = false;
  }

  /** A socket that closed while capture was stopped will not report it. */
  private settleClosed(): void {
    for (const connection of this.listed) {
      if (!connection.socket || !isClosed(connection.socket)) {
        continue;
      }
      connection.socket = null;
      // When and why are unknown, so both stay unset.
      if (connection.meta.state === 'open') {
        connection.meta.state = 'closed';
        connection.entry = null;
        this.publisher?.schedule();
      }
    }
  }

  private captureEvent(socket: object, event: unknown): void {
    if (typeof event !== 'object' || event === null) {
      return;
    }
    const source = event as {
      type?: unknown;
      data?: unknown;
      code?: unknown;
      reason?: unknown;
    };
    const type = source.type;
    if (
      type !== 'open' &&
      type !== 'message' &&
      type !== 'close' &&
      type !== 'error'
    ) {
      return;
    }
    const connection = this.connectionFor(socket);
    if (!connection) {
      return;
    }
    const meta = connection.meta;
    if (type === 'message') {
      this.addFrame(connection, 'in', source.data);
      return;
    }
    if (type === 'open') {
      meta.state = 'open';
      meta.openedAt = this.now();
    } else if (type === 'error') {
      meta.state = 'error';
    } else {
      const { code, reason } = source;
      meta.state = meta.state === 'error' ? 'error' : 'closed';
      meta.closedAt = this.now();
      connection.socket = null;
      if (typeof code === 'number') {
        meta.closeCode = code;
      }
      if (typeof reason === 'string' && reason) {
        meta.closeReason = scrubReason(reason);
      }
    }
    connection.entry = null;
    this.publisher?.flush();
    this.options.onLifecycle?.(type, meta.url.split('?')[0] ?? meta.url);
  }

  private captureSend(socket: object, data: unknown): void {
    // After a close `send` returns normally and transmits nothing.
    if (isClosed(socket)) {
      return;
    }
    const connection = this.connectionFor(socket);
    if (connection) {
      this.addFrame(connection, 'out', data);
    }
  }

  private connectionFor(socket: object): Connection | null {
    const known = this.connections.get(socket);
    if (known !== undefined) {
      return known;
    }
    const { url } = socket as { url?: unknown };
    if (typeof url !== 'string' || isDevSocket(url, this.context)) {
      this.connections.set(socket, null);
      return null;
    }
    const order = ++this.order;
    const closed = isClosed(socket);
    const connection: Connection = {
      meta: {
        id: uid('ws'),
        seq: order,
        // A fragment is never sent to the server, and can hide a token.
        url: redactUrlLike(url).split('#')[0] ?? '',
        state: closed ? 'closed' : 'open',
        firstSeenAt: this.now(),
        sentCount: 0,
        receivedCount: 0,
        sentBytes: 0,
        receivedBytes: 0,
      },
      head: [],
      headCount: 0,
      tail: [],
      pending: [],
      seenText: { in: false, out: false },
      entry: null,
      socket: closed ? null : socket,
      evicted: false,
    };
    this.connections.set(socket, connection);
    this.list(connection);
    return connection;
  }

  private list(connection: Connection): void {
    this.listed.push(connection);
    if (this.listed.length > MAX_SOCKETS) {
      const finished = this.listed.findIndex(
        ({ meta }) => meta.state !== 'open',
      );
      // The newcomer is last and never the one to go.
      const victim =
        finished >= 0 && finished < this.listed.length - 1 ? finished : 0;
      for (const evicted of this.listed.splice(victim, 1)) {
        evicted.evicted = true;
        evicted.pending = [];
        evicted.socket = null;
      }
    }
    this.listChanged = true;
  }

  private addFrame(
    connection: Connection,
    direction: SocketFrame['direction'],
    data: unknown,
  ): void {
    // Nothing would ever drain what an evicted connection queued.
    if (connection.evicted) {
      return;
    }
    const first = !connection.seenText[direction];
    // Only the newest of a burst survive to a publish, so their text is read
    // then. The head always survives, and a long string is not held on to.
    const read =
      typeof data === 'string' &&
      this.captureBodies &&
      connection.headCount >= HEAD_FRAMES &&
      data.length <= MAX_PARSED_CHARS
        ? { kind: 'text' as const, bytes: utf8Length(data), raw: data }
        : describeFrame(data, first, this.captureBodies);
    if (!read) {
      return;
    }
    if (read.kind === 'text') {
      connection.seenText[direction] = true;
    }
    const meta = connection.meta;
    if (direction === 'in') {
      meta.receivedCount++;
      meta.receivedBytes += read.bytes;
    } else {
      meta.sentCount++;
      meta.sentBytes += read.bytes;
    }
    const order = ++this.order;
    const stamp = {
      seq: meta.sentCount + meta.receivedCount,
      timestamp: this.now(),
      direction,
    };
    const item: Kept | Unread =
      'raw' in read
        ? { order, stamp, raw: read.raw, first }
        : { order, frame: { ...stamp, ...read } };
    // A deferred item only occurs once the head is full.
    if (connection.headCount < HEAD_FRAMES && 'frame' in item) {
      connection.headCount++;
      connection.head.push(item);
    } else {
      connection.pending.push(item);
      if (connection.pending.length > PENDING_FRAMES) {
        connection.pending.shift();
      }
    }
    connection.entry = null;
    this.publisher?.schedule();
  }

  private publish(): void {
    for (const connection of this.listed) {
      if (connection.pending.length > 0) {
        const read = connection.pending.map((item) =>
          'raw' in item ? readUnread(item) : item,
        );
        connection.tail = connection.tail.concat(read).slice(-TAIL_FRAMES);
        connection.pending = [];
      }
    }
    this.enforceFrameCap();
    let changed = this.listChanged;
    const sockets = this.listed.map((connection) => {
      if (!connection.entry) {
        changed = true;
        const frames = connection.head
          .concat(connection.tail)
          .map((kept) => kept.frame);
        const { sentCount, receivedCount } = connection.meta;
        connection.entry = {
          ...connection.meta,
          dropped: sentCount + receivedCount - frames.length,
          frames,
        };
      }
      return connection.entry;
    });
    if (!changed) {
      return;
    }
    this.listChanged = false;
    try {
      this.options.onEntries(sockets);
    } catch {
      // A failing store listener must not break the app, stop() or a save.
    }
  }

  /** Oldest frames go first, a connection's latest ones only as a last resort. */
  private enforceFrameCap(): void {
    let total = 0;
    for (const { head, tail } of this.listed) {
      total += head.length + tail.length;
    }
    if (total <= MAX_FRAMES) {
      return;
    }
    const candidates: Array<{ order: number; guarded: boolean }> = [];
    for (const { head, tail } of this.listed) {
      for (const { order } of head) {
        candidates.push({ order, guarded: true });
      }
      tail.forEach(({ order }, index) => {
        candidates.push({
          order,
          guarded: index >= tail.length - GUARDED_TAIL_FRAMES,
        });
      });
    }
    candidates.sort(
      (a, b) => Number(a.guarded) - Number(b.guarded) || a.order - b.order,
    );
    const evicted = new Set(
      candidates.slice(0, total - MAX_FRAMES).map(({ order }) => order),
    );
    const survives = ({ order }: Kept): boolean => !evicted.has(order);
    for (const connection of this.listed) {
      const head = connection.head.filter(survives);
      const tail = connection.tail.filter(survives);
      if (
        head.length + tail.length !==
        connection.head.length + connection.tail.length
      ) {
        connection.head = head;
        connection.tail = tail;
        connection.entry = null;
      }
    }
  }
}
