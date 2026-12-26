import { AppInspector } from '../src/core';
import type { PushLogEntry } from '../src/core/types';
import {
  MAX_SAVED_CHARS,
  parseSession,
  serializeSession,
  toPersistedSession,
  type SessionInput,
} from '../src/modules/persistence/format';

const META = { savedAt: 1_700_000_000_000, reason: 'background' } as const;

function push(i: number, patch: Partial<PushLogEntry> = {}): PushLogEntry {
  return {
    id: `push_${i}`,
    seq: i,
    timestamp: 1_000 + i,
    event: 'received',
    dataKeys: [],
    dataKeyCount: 0,
    payloadChars: 0,
    truncated: false,
    ...patch,
  };
}

function input(patch: Partial<SessionInput> = {}): SessionInput {
  return { session: 's', startedAt: 900, events: [], ...patch };
}

function roundTrip(entries: PushLogEntry[]) {
  return parseSession(serializeSession(input({ pushes: entries }), META))
    ?.pushes;
}

function savedKeys(dataKeys: string[]): string[] | undefined {
  return roundTrip([push(1, { dataKeys, dataKeyCount: dataKeys.length })])?.[0]
    ?.dataKeys;
}

describe('saved push rows', () => {
  it('keeps the metadata and nothing of the content', () => {
    const value = serializeSession(
      input({
        pushes: [
          push(1, {
            event: 'opened',
            appState: 'background',
            source: 'firebase',
            screen: 'Cart',
            sentAt: 999,
            messageId: 'SENT_MESSAGE_ID',
            title: 'SENT_TITLE',
            body: 'SENT_BODY',
            data: { orderId: 'SENT_VALUE' },
            dataKeys: ['orderId'],
            dataKeyCount: 1,
            payloadChars: 31,
            truncated: true,
          }),
        ],
      }),
      META,
    );
    expect(value).not.toMatch(/SENT_/);
    expect(parseSession(value)?.pushes).toEqual([
      {
        id: 'push_1',
        seq: 1,
        timestamp: 1_001,
        event: 'opened',
        appState: 'background',
        source: 'firebase',
        screen: 'Cart',
        sentAt: 999,
        dataKeys: ['orderId'],
        dataKeyCount: 1,
        payloadChars: 31,
        truncated: true,
      },
    ]);
  });

  it('scrubs the labels again and drops values outside the allowlists', () => {
    const raw = {
      ...push(1),
      source: 'Bearer SENT_SOURCE_12345678',
      screen: 'Cart?token=SENT_SCREEN',
      appState: 'SENT_STATE',
      sentAt: 1e20,
      dataKeys: 'SENT_KEYS',
      dataKeyCount: -4,
      payloadChars: 'SENT_SIZE',
      truncated: 'SENT_FLAG',
      extra: 'SENT_EXTRA',
    };
    const parsed = parseSession(
      JSON.stringify({
        version: 2,
        savedAt: 1,
        session: 's',
        startedAt: 1,
        events: [],
        pushes: [raw],
      }),
    );
    expect(JSON.stringify(parsed?.pushes)).not.toMatch(/SENT_/);
    expect(parsed?.pushes?.[0]).toMatchObject({
      dataKeys: [],
      dataKeyCount: 0,
      payloadChars: 0,
      truncated: false,
    });
    expect(parsed?.pushes?.[0]).not.toHaveProperty('appState');
    expect(parsed?.pushes?.[0]).not.toHaveProperty('sentAt');
  });

  it.each([
    ['a phone number', '+998901234567'],
    ['an email', 'user@example.com'],
    ['a UUID', 'user_3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a1b'],
    ['a digit run', 'order_482913'],
    ['a long name', 'k'.repeat(41)],
    ['no letter', '12-34'],
    ['a token', 'a1B2c3D4e5F6a7B8c9D0e1F2a3B4c5D6'],
    ['a masked name', '[redacted]'],
  ])('leaves out a data key that is %s', (_label, key) => {
    expect(savedKeys([key, 'orderId'])).toEqual(['orderId']);
  });

  it('keeps at most 10 key names and the full count', () => {
    const names = Array.from({ length: 14 }, (_, i) => `key${i}`);
    const saved = roundTrip([
      push(1, { dataKeys: names, dataKeyCount: 14 }),
    ])?.[0];
    expect(saved?.dataKeys).toEqual(names.slice(0, 10));
    expect(saved?.dataKeyCount).toBe(14);
  });

  it('keeps a short name next to pathologically long ones', () => {
    for (const unit of ['a', '1', '-', '@', '/', 'f0-', '12345a', 'aB1', '+']) {
      const key = unit.repeat(Math.ceil(4096 / unit.length)).slice(0, 4096);
      expect(savedKeys([key, 'orderId', `${key}!`])).toEqual(['orderId']);
    }
  });

  it('gives up the key names before the row', () => {
    const [saved] =
      roundTrip([
        push(1, {
          source: '"'.repeat(200),
          screen: '\\'.repeat(200),
          dataKeys: Array.from({ length: 10 }, () => 'a"'.repeat(20)),
          dataKeyCount: 10,
        }),
      ]) ?? [];
    expect(saved?.id).toBe('push_1');
    expect(saved?.dataKeys).toEqual([]);
    expect(saved?.dataKeyCount).toBe(10);
  });

  it('reads the same after a second save', () => {
    const first = roundTrip([
      push(1, {
        source: `${'word '.repeat(30)}end`,
        screen: 'Cart',
        dataKeys: ['type'],
        dataKeyCount: 1,
      }),
    ]);
    expect(first).toHaveLength(1);
    expect(first && roundTrip(first)).toEqual(first);
  });

  it('keeps the newest 50', () => {
    const saved = roundTrip(Array.from({ length: 70 }, (_, i) => push(i)));
    expect(saved).toHaveLength(50);
    expect(saved?.[0]?.id).toBe('push_20');
    expect(saved?.at(-1)?.id).toBe('push_69');
  });

  it('skips a malformed row and keeps the rest', () => {
    const parsed = parseSession(
      JSON.stringify({
        version: 2,
        savedAt: 1,
        session: 's',
        startedAt: 1,
        events: [],
        pushes: [
          null,
          'row',
          [],
          {},
          { ...push(1), event: 'other' },
          { ...push(2), timestamp: 'yesterday' },
          { ...push(3), id: 3 },
          push(4),
        ],
      }),
    );
    expect(parsed?.pushes?.map((row) => row.id)).toEqual(['push_4']);
  });

  it('loads a save that has no pushes, and a 0.3.x one', () => {
    const version2 = parseSession(serializeSession(input(), META));
    expect(version2).not.toBeNull();
    expect(version2?.pushes).toBeUndefined();

    const old = { savedAt: 5, session: 'old', startedAt: 1, events: [] };
    const parsed = parseSession(JSON.stringify(old));
    expect(parsed && toPersistedSession(parsed)).toEqual(old);
  });

  it('hands the rows to the public session', () => {
    const parsed = parseSession(
      serializeSession(input({ pushes: [push(1)] }), META),
    );
    expect(parsed && toPersistedSession(parsed).pushes).toHaveLength(1);
  });

  it('stays under the total cap next to full buffers', () => {
    const value = serializeSession(
      input({
        events: Array.from({ length: 500 }, (_, i) => ({
          id: `e${i}`,
          type: 'lifecycle' as const,
          label: 'a'.repeat(1800),
          timestamp: i,
          sinceStartMs: i,
          severity: 'info' as const,
        })),
        pushes: Array.from({ length: 50 }, (_, i) =>
          push(i, { dataKeys: ['orderId'], dataKeyCount: 1 }),
        ),
      }),
      META,
    );
    expect(value.length).toBeLessThanOrEqual(MAX_SAVED_CHARS);
    expect(parseSession(value)?.pushes).toHaveLength(50);
  });
});

describe('a reported notification in the saved session', () => {
  afterEach(() => {
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
  });

  it('is written without its content', async () => {
    const store = new Map<string, string>();
    AppInspector.configure({
      storage: {
        getItem: (key) => Promise.resolve(store.get(key) ?? null),
        setItem: (key, value) => {
          store.set(key, value);
          return Promise.resolve();
        },
        removeItem: (key) => {
          store.delete(key);
          return Promise.resolve();
        },
      },
    });
    AppInspector.start();
    AppInspector.trackPush({
      id: 'SENT_ID',
      title: 'SENT_TITLE',
      body: 'SENT_BODY',
      data: { orderId: 'SENT_VALUE' },
    });
    await AppInspector.persist();

    const saved = [...store.values()].join('');
    expect(saved).toContain('"dataKeys":["orderId"]');
    expect(saved).not.toMatch(/SENT_/);
  });
});
