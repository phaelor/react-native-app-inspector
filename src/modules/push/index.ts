import type { PushAppState, PushEvent, PushLogEntry } from '../../core/types';
import { cleanData, cleanText } from './redact';

const MAX_LABEL_CHARS = 60;
const MAX_ID_CHARS = 200;
const MAX_SCREEN_CHARS = 128;
/** The largest time a `Date` can hold. */
const MAX_DATE_MS = 8.64e15;

const EVENTS: readonly PushEvent[] = ['received', 'opened', 'dismissed'];
const APP_STATES: readonly PushAppState[] = [
  'foreground',
  'background',
  'quit',
];

export function toPushEvent(value: unknown): PushEvent | undefined {
  return EVENTS.find((event) => event === value);
}

export function toPushAppState(value: unknown): PushAppState | undefined {
  return APP_STATES.find((state) => state === value);
}

/** One field of an object the library does not control. */
function read(input: object, key: string): unknown {
  try {
    return Reflect.get(input, key) as unknown;
  } catch {
    return undefined;
  }
}

export interface PushLoggerOptions {
  onEntry: (entry: PushLogEntry) => void;
  getScreen?: () => string | undefined;
  /** Used for `received` when the input does not say. */
  getAppState?: () => PushAppState | undefined;
  now?: () => number;
}

/** Turns one reported notification into a redacted, bounded entry. */
export class PushLogger {
  private readonly options: PushLoggerOptions;
  private readonly now: () => number;
  private seq = 0;

  constructor(options: PushLoggerOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  /** Never throws. Anything but an object is ignored. */
  record(input: unknown): void {
    try {
      if (typeof input === 'object' && input !== null) {
        this.options.onEntry(this.toEntry(input));
      }
    } catch {
      // Reporting a notification must not break the app's handler.
    }
  }

  private toEntry(input: object): PushLogEntry {
    const title = cleanText(read(input, 'title'));
    const body = cleanText(read(input, 'body'));
    const data = cleanData(read(input, 'data'));
    const source = cleanText(read(input, 'source'), MAX_LABEL_CHARS).text;
    const id = read(input, 'id');
    // Not sliced first: a token cut in half would no longer look like one.
    const messageId = cleanText(id, MAX_ID_CHARS).text;
    const sentAt = read(input, 'sentAt');
    const event = toPushEvent(read(input, 'event')) ?? 'received';
    // A tap usually brings the app forward before it is reported, so the
    // current state says nothing about where `opened` or `dismissed` happened.
    const appState =
      toPushAppState(read(input, 'appState')) ??
      (event === 'received' ? this.options.getAppState?.() : undefined);
    const screen = cleanText(
      this.options.getScreen?.()?.slice(0, MAX_SCREEN_CHARS),
      MAX_SCREEN_CHARS,
    ).text;
    const seq = ++this.seq;
    const entry: PushLogEntry = {
      id: `push_${seq}`,
      seq,
      timestamp: this.now(),
      event,
      dataKeys: data.keys,
      dataKeyCount: data.keyCount,
      payloadChars:
        (title.text?.length ?? 0) +
        (body.text?.length ?? 0) +
        (data.data === undefined
          ? 0
          : (JSON.stringify(data.data)?.length ?? 0)),
      truncated: title.cut || body.cut || data.cut,
    };
    if (appState) {
      entry.appState = appState;
    }
    if (source) {
      entry.source = source;
    }
    if (screen) {
      entry.screen = screen;
    }
    if (typeof sentAt === 'number' && Math.abs(sentAt) <= MAX_DATE_MS) {
      entry.sentAt = sentAt;
    }
    if (messageId) {
      entry.messageId = messageId;
    }
    if (title.text !== undefined) {
      entry.title = title.text;
    }
    if (body.text !== undefined) {
      entry.body = body.text;
    }
    if (data.data !== undefined) {
      entry.data = data.data;
    }
    return entry;
  }
}
