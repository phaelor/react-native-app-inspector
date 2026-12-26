import * as redact from '../src/modules/network/redact';
import {
  MAX_SAVED_CHARS,
  SESSION_TTL_MS,
  parseSession,
  serializeSession,
  toPersistedSession,
  type SessionInput,
} from '../src/modules/persistence/format';
import type {
  ConsoleLogEntry,
  NetworkLogEntry,
  PerformanceSample,
  ScreenProfile,
  TimelineEvent,
} from '../src/core/types';

// A frozen copy of the 0.3.1 guard: a downgrade must still read a v2 save.
function guard031(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    typeof v.savedAt === 'number' &&
    typeof v.session === 'string' &&
    typeof v.startedAt === 'number' &&
    Array.isArray(v.events)
  );
}

const META = { savedAt: 1_700_000_000_000, reason: 'background' } as const;

function event(i: number, patch: Partial<TimelineEvent> = {}): TimelineEvent {
  return {
    id: `e${i}`,
    type: 'lifecycle',
    label: `event ${i}`,
    timestamp: 1_000 + i,
    sinceStartMs: i,
    severity: 'info',
    ...patch,
  };
}

function sample(i: number, patch: Partial<PerformanceSample> = {}) {
  return {
    timestamp: 1_000 + i * 1000,
    jsFps: 60,
    uiFps: 59,
    jankyFrames: 0,
    longestFrameMs: 16,
    ...patch,
  };
}

function request(i: number, patch: Partial<NetworkLogEntry> = {}) {
  return {
    id: `n${i}`,
    method: 'GET',
    url: `https://api.example.com/items/${i}`,
    status: 200,
    startedAt: 2_000 + i,
    durationMs: 40,
    ...patch,
  };
}

function logLine(
  i: number,
  patch: Partial<ConsoleLogEntry> = {},
): ConsoleLogEntry {
  return {
    id: `l${i}`,
    seq: i,
    timestamp: 3_000 + i,
    level: 'warn',
    message: `line ${i}`,
    ...patch,
  };
}

function screen(
  name: string,
  patch: Partial<ScreenProfile> = {},
): ScreenProfile {
  return {
    screen: name,
    visits: 2,
    score: 90,
    render: { commits: 4, avgMs: 3, slowRenders: 0, worstMs: 8 },
    fps: { average: 58, drops: 1, jank: 2, frozen: 0 },
    memory: {},
    network: { requests: 1, slowRequests: 0, worstMs: 40 },
    interactions: { count: 0, slowCount: 0, worstMs: 0 },
    problems: [],
    ...patch,
  };
}

function input(patch: Partial<SessionInput> = {}): SessionInput {
  return {
    session: 'sess-1',
    startedAt: 900,
    events: [event(1), event(2)],
    performance: [sample(1)],
    network: [request(1)],
    screens: [screen('Home')],
    startup: {
      startedAt: 800,
      timeToInteractiveMs: 420,
      marks: [{ name: 'app-ready', at: 1200, sinceStartMs: 400 }],
    },
    device: {
      os: 'ios',
      osVersion: '18.0',
      appVersion: '1.2.3',
      buildNumber: '45',
      deviceModel: 'iPhone',
      isEmulator: true,
    },
    ...patch,
  };
}

function roundTrip(i: SessionInput) {
  return parseSession(serializeSession(i, META));
}

describe('serializeSession / parseSession', () => {
  it('round-trips every slice', () => {
    const parsed = roundTrip(input());
    expect(parsed).toEqual({
      version: 2,
      reason: 'background',
      savedAt: META.savedAt,
      session: 'sess-1',
      startedAt: 900,
      events: [event(1), event(2)],
      performance: [sample(1)],
      network: [request(1)],
      screens: [
        expect.objectContaining({ screen: 'Home', visits: 2, score: 90 }),
      ],
      startup: {
        startedAt: 800,
        timeToInteractiveMs: 420,
        marks: [{ name: 'app-ready', at: 1200, sinceStartMs: 400 }],
      },
      device: expect.objectContaining({ os: 'ios', isEmulator: true }),
    });
  });

  it('writes a value the frozen 0.3.1 guard accepts', () => {
    const value: unknown = JSON.parse(serializeSession(input(), META));
    expect(guard031(value)).toBe(true);
  });

  it('is stable across a second save of what was loaded', () => {
    const first = roundTrip(input());
    expect(first).not.toBeNull();
    const second = first && roundTrip(first);
    expect(second).toEqual(first);
  });

  it('saves no body or header, key or value', () => {
    const noisy = {
      ...request(1),
      requestBody: 'SENT_REQ_BODY',
      responseBody: { secret: 'SENT_RES_BODY' },
      requestHeaders: { authorization: 'SENT_REQ_HEADER' },
      responseHeaders: { 'set-cookie': 'SENT_RES_HEADER' },
    };
    const value = serializeSession(input({ network: [noisy] }), META);
    expect(value).not.toMatch(/SENT_/);
    expect(value).not.toMatch(/requestBody|responseBody|Headers/);
    expect(roundTrip(input({ network: [noisy] }))?.network).toEqual([
      request(1),
    ]);
  });

  it('keeps the newest 500 entries of each buffer', () => {
    const many = input({
      events: Array.from({ length: 800 }, (_, i) => event(i)),
      performance: Array.from({ length: 800 }, (_, i) => sample(i)),
      network: Array.from({ length: 800 }, (_, i) => request(i)),
    });
    const parsed = roundTrip(many);
    expect(parsed?.events).toHaveLength(500);
    expect(parsed?.events[0]?.id).toBe('e300');
    expect(parsed?.events[499]?.id).toBe('e799');
    expect(parsed?.performance).toHaveLength(500);
    expect(parsed?.network).toHaveLength(500);
    expect(parsed?.network?.[0]?.id).toBe('n300');
  });

  it('shrinks an oversized event to a short label and no data', () => {
    const big = event(1, {
      label: 'x'.repeat(5000),
      data: { note: 'y'.repeat(400), more: 'z'.repeat(400) },
    });
    const saved = roundTrip(input({ events: [big] }))?.events[0];
    expect(saved?.label).toHaveLength(512);
    expect(saved?.data).toEqual({ truncated: true });
  });

  it('cuts a URL at 512 characters', () => {
    const long = request(1, {
      url: `https://api.example.com/search?q=${'a'.repeat(2000)}`,
    });
    const saved = roundTrip(input({ network: [long] }))?.network?.[0];
    expect(saved?.url).toHaveLength(512);
    expect(saved?.url.startsWith('https://api.example.com/search?q=aaa')).toBe(
      true,
    );
  });

  it('stays under the total cap on a maximum-size state, newest first', () => {
    const heavyScreen = (i: number): ScreenProfile =>
      screen(`Screen${i}`, {
        problems: Array.from({ length: 20 }, () => ({
          kind: 'render' as const,
          severity: 'warn' as const,
          label: 'p'.repeat(300),
        })),
      });
    const huge = input({
      events: Array.from({ length: 500 }, (_, i) =>
        event(i, { label: 'a'.repeat(1800) }),
      ),
      performance: Array.from({ length: 500 }, (_, i) =>
        sample(i, { screen: 's'.repeat(128) }),
      ),
      network: Array.from({ length: 500 }, (_, i) =>
        request(i, { url: `https://api.example.com/${'p'.repeat(600)}` }),
      ),
      screens: Array.from({ length: 60 }, (_, i) => heavyScreen(i)),
    });
    const value = serializeSession(huge, META);
    expect(value.length).toBeLessThanOrEqual(MAX_SAVED_CHARS);
    const parsed = parseSession(value);
    expect(parsed).not.toBeNull();
    expect(parsed?.events.at(-1)?.id).toBe('e499');
    expect(parsed?.performance?.at(-1)?.timestamp).toBe(1_000 + 499 * 1000);
    expect(parsed?.network?.at(-1)?.id).toBe('n499');
    // Trimmed from the old end, not the new one.
    const kept = parsed?.events.length ?? 0;
    expect(kept).toBeGreaterThan(0);
    expect(parsed?.events[0]?.id).toBe(`e${500 - kept}`);
    expect(parsed?.screens).toHaveLength(50);
  });

  it('writes at most the cap per buffer, not only reads that many', () => {
    const raw = JSON.parse(
      serializeSession(
        input({
          events: Array.from({ length: 800 }, (_, i) => event(i)),
          network: Array.from({ length: 800 }, (_, i) => request(i)),
          screens: Array.from({ length: 60 }, (_, i) => screen(`S${i}`)),
          startup: {
            marks: Array.from({ length: 80 }, (_, i) => ({
              name: `m${i}`,
              at: i,
              sinceStartMs: i,
            })),
          },
        }),
        META,
      ),
    ) as {
      events: unknown[];
      network: unknown[];
      screens: unknown[];
      startup: { marks: { name: string }[] };
    };
    expect(raw.events).toHaveLength(500);
    expect(raw.network).toHaveLength(500);
    expect(raw.screens).toHaveLength(50);
    expect(raw.startup.marks).toHaveLength(50);
    expect(raw.startup.marks[0]?.name).toBe('m30');
  });

  it('keeps the worst 50 screens, which the profiles list first', () => {
    const screens = Array.from({ length: 60 }, (_, i) =>
      screen(`Screen${i}`, { score: i }),
    );
    const names = roundTrip(input({ screens }))?.screens?.map((s) => s.screen);
    expect(names).toHaveLength(50);
    expect(names?.[0]).toBe('Screen0');
    expect(names?.[49]).toBe('Screen49');
  });

  it('keeps a screen with many problems and a long URL, cut down', () => {
    const busy = screen('Checkout', {
      network: {
        requests: 9,
        slowRequests: 5,
        worstMs: 4000,
        worstUrl: `https://api.example.com/checkout?${'q=1&'.repeat(100)}`,
      },
      problems: Array.from({ length: 7 }, (_, i) => ({
        kind: 'network' as const,
        severity: 'warn' as const,
        label: `Slow request ${i} ${'x'.repeat(280)}`,
      })),
    });
    const saved = roundTrip(input({ screens: [busy] }))?.screens;
    expect(saved).toHaveLength(1);
    expect(saved?.[0]?.screen).toBe('Checkout');
    expect(saved?.[0]?.problems).toHaveLength(3);
    expect(saved?.[0]?.problems[0]?.label.length).toBeLessThanOrEqual(160);
    expect(saved?.[0]?.network.worstUrl?.length).toBeLessThanOrEqual(128);
  });

  it('keeps the limits it documents', () => {
    expect(MAX_SAVED_CHARS).toBe(512_000);
    expect(SESSION_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  describe('repeated saves', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('scrubs an entry once and reuses it on the next save', () => {
      const events = [event(1, { label: 'a' }), event(2, { label: 'b' })];
      const network = [request(1)];
      const base = input({ events, network, performance: [], screens: [] });
      const first = serializeSession(base, META);
      const text = jest.spyOn(redact, 'redactText');
      const url = jest.spyOn(redact, 'scrubPersistedUrl');
      const second = serializeSession(base, META);
      expect(second).toBe(first);
      expect(text).not.toHaveBeenCalled();
      expect(url).not.toHaveBeenCalled();
    });

    it('scrubs again an entry that was replaced by a patched copy', () => {
      const original = request(1);
      const events = [event(1)];
      serializeSession(input({ events, network: [original] }), META);
      const url = jest.spyOn(redact, 'scrubPersistedUrl');
      const patched = { ...original, status: 500, durationMs: 900 };
      const value = serializeSession(
        input({ events, network: [patched] }),
        META,
      );
      expect(url).toHaveBeenCalled();
      expect(parseSession(value)?.network?.[0]).toMatchObject({
        status: 500,
        durationMs: 900,
      });
    });

    it('does not remember an entry that failed to serialise', () => {
      let broken = true;
      const flaky = event(1);
      Object.defineProperty(flaky, 'label', {
        get() {
          if (broken) {
            throw new Error('boom');
          }
          return 'fine';
        },
        enumerable: true,
      });
      const base = input({ events: [flaky] });
      expect(parseSession(serializeSession(base, META))?.events).toEqual([]);
      broken = false;
      expect(parseSession(serializeSession(base, META))?.events).toHaveLength(
        1,
      );
    });
  });

  it('lets a big buffer use the share a small one leaves', () => {
    const value = serializeSession(
      input({
        events: Array.from({ length: 500 }, (_, i) =>
          event(i, { label: 'a'.repeat(1800) }),
        ),
        performance: [],
        network: [],
      }),
      META,
    );
    const parsed = parseSession(value);
    // 500 x ~1.9k chars is ~950k, so trimmed, but far more than a third.
    expect(parsed?.events.length).toBeGreaterThan(200);
    expect(value.length).toBeLessThanOrEqual(MAX_SAVED_CHARS);
  });

  it('does not let one unserialisable entry block the save', () => {
    const throwing = event(3);
    Object.defineProperty(throwing, 'label', {
      get() {
        throw new Error('boom');
      },
      enumerable: true,
    });
    const withBigInt = { ...event(4), timestamp: BigInt(5) };
    const parsed = roundTrip(
      input({
        events: [
          event(1),
          throwing,
          withBigInt as unknown as TimelineEvent,
          event(2),
        ],
      }),
    );
    expect(parsed?.events.map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  it('keeps no data for an action and only fatal and source for an error', () => {
    const parsed = roundTrip(
      input({
        events: [
          event(1, { type: 'action', data: { payload: { card: '4111' } } }),
          event(2, {
            type: 'error',
            severity: 'error',
            data: { fatal: true, source: 'global', stack: 'SENT_STACK', x: 1 },
          }),
        ],
      }),
    );
    expect(parsed?.events[0]?.data).toBeUndefined();
    expect(parsed?.events[1]?.data).toEqual({ fatal: true, source: 'global' });
  });

  it('keeps scalars of other events, drops secret keys and objects', () => {
    const parsed = roundTrip(
      input({
        events: [
          event(1, {
            type: 'memory',
            data: {
              beforeMb: 10,
              deltaMb: 1.5,
              flag: true,
              password: 'SENT_PW',
              nested: { a: 1 },
              list: [1, 2],
            },
          }),
        ],
      }),
    );
    expect(parsed?.events[0]?.data).toEqual({
      beforeMb: 10,
      deltaMb: 1.5,
      flag: true,
    });
  });

  it('scrubs a secret in every slice', () => {
    const value = serializeSession(
      input({
        events: [
          event(1, {
            type: 'network',
            label: 'GET /reset/0123456789abcdef0123456789abcdef',
            data: {
              url: 'https://u:SENT_PASS@h.example/reset/0123456789abcdef0123456789abcdef?token=SENT_QUERY#access_token=SENT_FRAG',
              status: 200,
            },
          }),
          event(2, {
            type: 'error',
            label: 'Error: failed with Bearer SENT_BEARER_TOKEN12345',
            severity: 'error',
          }),
          event(3, { label: 'refresh_token=SENT_REFRESH done' }),
          event(4, {
            type: 'memory',
            data: { note: 'Bearer SENT_MEMORY12345678' },
          }),
          event(5, { screen: 'Cart?token=SENT_EVENT_SCREEN' }),
        ],
        network: [
          request(1, {
            url: 'https://u:SENT_PASS2@h.example/a/0123456789abcdef0123456789abcdef?code=1&token=SENT_QUERY2#access_token=SENT_FRAG2',
          }),
        ],
        performance: [sample(1, { screen: 'Home?token=SENT_SCREEN' })],
        screens: [
          screen('Cart?token=SENT_NAME', {
            network: {
              requests: 1,
              slowRequests: 1,
              worstMs: 3000,
              worstUrl:
                'https://h.example/confirm/0123456789abcdef0123456789abcdef?token=SENT_WORST',
            },
            problems: [
              {
                kind: 'network',
                severity: 'warn',
                label:
                  'Slow request - GET https://h.example/x?token=SENT_PROBLEM',
              },
            ],
          }),
        ],
        startup: {
          marks: [
            { name: 'Bearer SENT_MARK_TOKEN1234', at: 1, sinceStartMs: 1 },
          ],
        },
      }),
      META,
    );
    expect(value).not.toMatch(/SENT_/);
    expect(value).not.toMatch(/0123456789abcdef/);
    expect(value).toContain(':id');
  });

  it('scrubs a JWT and a percent-encoded token used as path segments', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9SENT.eyJzdWIiOiIxMjM0NTY3ODkwIn0SENT.dBjftJeZ4CVPmB92K27uhbUJU1p1r';
    const encoded = 'AbCdEfGhIjKlMnOpQrStUvSENT%3D%3D';
    const value = serializeSession(
      input({
        events: [
          event(1, {
            type: 'network',
            data: { url: `https://h.example/verify/${jwt}/x`, status: 200 },
          }),
          event(2, {
            type: 'network',
            data: { url: `https://h.example/reset/${encoded}`, status: 200 },
          }),
        ],
        network: [
          request(1, { url: `https://h.example/verify/${jwt}/x` }),
          request(2, { url: `https://h.example/reset/${encoded}` }),
        ],
      }),
      META,
    );
    expect(value).not.toMatch(/SENT/);
    expect(parseSession(value)?.network?.map((r) => r.url)).toEqual([
      'https://h.example/verify/:id/x',
      'https://h.example/reset/:id',
    ]);
  });

  it('writes a slice only when it was given', () => {
    const parsed = roundTrip({
      session: 's',
      startedAt: 1,
      events: [event(1)],
      network: [],
    });
    expect(parsed?.network).toEqual([]);
    expect(parsed?.performance).toBeUndefined();
    expect(parsed?.screens).toBeUndefined();
    expect(parsed?.startup).toBeUndefined();
    expect(parsed?.device).toBeUndefined();
  });

  describe('logs', () => {
    it('keeps the text of warn and error, only the metadata of the rest', () => {
      const parsed = roundTrip(
        input({
          logs: [
            logLine(1, { level: 'log', message: 'user@example.com opened' }),
            logLine(2, { level: 'info', message: 'info text' }),
            logLine(3, { level: 'debug', message: 'debug text' }),
            logLine(4, { level: 'warn', message: 'careful' }),
            logLine(5, { level: 'error', message: 'broke', screen: 'Cart' }),
          ],
        }),
      );
      expect(parsed?.logs?.map((l) => [l.level, l.message])).toEqual([
        ['log', ''],
        ['info', ''],
        ['debug', ''],
        ['warn', 'careful'],
        ['error', 'broke'],
      ]);
      expect(parsed?.logs?.[4]).toMatchObject({
        id: 'l5',
        seq: 5,
        timestamp: 3_005,
        screen: 'Cart',
      });
    });

    it('never writes a secret from a log line', () => {
      const jwt =
        'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlc2lnbmF0dXJl';
      const value = serializeSession(
        input({
          logs: [
            logLine(1, {
              level: 'log',
              message: 'Bearer SENT_LOG_BEARER12345',
            }),
            logLine(2, {
              level: 'warn',
              message: `Bearer SENT_WARN_BEARER12345 token=SENT_WARN_TOKEN ${jwt}`,
              screen: 'Cart?token=SENT_LOG_SCREEN',
            }),
            logLine(3, {
              level: 'error',
              message:
                'password=SENT_ERR_PW https://u:SENT_ERR_PASS@h.example/x',
            }),
          ],
        }),
        META,
      );
      expect(value).not.toMatch(/SENT_/);
      expect(value).not.toContain(jwt);
    });

    it('keeps the newest 200 lines', () => {
      const parsed = roundTrip(
        input({
          logs: Array.from({ length: 260 }, (_, i) => logLine(i)),
        }),
      );
      expect(parsed?.logs).toHaveLength(200);
      expect(parsed?.logs?.[0]?.id).toBe('l60');
      expect(parsed?.logs?.at(-1)?.id).toBe('l259');
    });

    it('cuts a message at 300 characters', () => {
      const parsed = roundTrip(
        input({
          logs: [logLine(1, { level: 'error', message: 'a'.repeat(900) })],
        }),
      );
      expect(parsed?.logs?.[0]?.message).toHaveLength(300);
    });

    it('keeps the count of lines the rate limit skipped', () => {
      const parsed = roundTrip(
        input({
          logs: [logLine(1, { level: 'warn', message: '', skipped: 42 })],
        }),
      );
      expect(parsed?.logs?.[0]?.skipped).toBe(42);
    });

    it('writes the slice only when it was given', () => {
      const without = roundTrip(input());
      expect(without?.logs).toBeUndefined();
      expect(roundTrip(input({ logs: [] }))?.logs).toEqual([]);
    });

    it('stays under the total cap next to full buffers', () => {
      const value = serializeSession(
        input({
          events: Array.from({ length: 500 }, (_, i) =>
            event(i, { label: 'a'.repeat(1800) }),
          ),
          network: Array.from({ length: 500 }, (_, i) =>
            request(i, { url: `https://api.example.com/${'p'.repeat(600)}` }),
          ),
          logs: Array.from({ length: 500 }, (_, i) =>
            logLine(i, { message: 'm'.repeat(300) }),
          ),
        }),
        META,
      );
      expect(value.length).toBeLessThanOrEqual(MAX_SAVED_CHARS);
      expect(parseSession(value)?.logs?.at(-1)?.id).toBe('l499');
    });
  });
});

describe('parseSession', () => {
  const v1 = {
    savedAt: 5,
    session: 'old',
    startedAt: 1,
    events: [event(1), event(2)],
  };

  it('loads a 0.3.x save as version 1, timeline only', () => {
    const parsed = parseSession(JSON.stringify(v1));
    expect(parsed).toMatchObject({
      version: 1,
      reason: 'unknown',
      session: 'old',
    });
    expect(parsed?.events).toEqual(v1.events);
    expect(parsed?.performance).toBeUndefined();
    expect(parsed?.network).toBeUndefined();
  });

  it('gives a 0.3.x save its old public shape', () => {
    const parsed = parseSession(JSON.stringify(v1));
    expect(parsed && toPersistedSession(parsed)).toEqual(v1);
  });

  it('hands out copies of the lists it keeps', () => {
    const parsed = roundTrip(input());
    if (!parsed) {
      throw new Error('session did not parse');
    }
    const publicShape = toPersistedSession(parsed);
    for (const key of [
      'events',
      'network',
      'performance',
      'screens',
    ] as const) {
      expect(publicShape[key]).toEqual(parsed[key]);
      expect(publicShape[key]).not.toBe(parsed[key]);
    }
    publicShape.network?.pop();
    publicShape.performance?.pop();
    publicShape.screens?.pop();
    expect(parsed.network).toHaveLength(1);
    expect(parsed.performance).toHaveLength(1);
    expect(parsed.screens).toHaveLength(1);
  });

  it('exposes the new fields on a version 2 save', () => {
    const parsed = roundTrip(input());
    const publicShape = parsed && toPersistedSession(parsed);
    expect(publicShape).toMatchObject({ version: 2, reason: 'background' });
    expect(publicShape?.network).toHaveLength(1);
  });

  it.each([
    ['corrupt JSON', '{"savedAt":'],
    ['a non-object', '42'],
    ['null', 'null'],
    ['an array', '[]'],
    ['events that are not an array', JSON.stringify({ ...v1, events: {} })],
    ['a missing savedAt', JSON.stringify({ ...v1, savedAt: undefined })],
    ['a string startedAt', JSON.stringify({ ...v1, startedAt: '1' })],
    ['a newer version', JSON.stringify({ ...v1, version: 3 })],
    ['a version that is not a number', JSON.stringify({ ...v1, version: '2' })],
  ])('returns null for %s', (_case, raw) => {
    expect(parseSession(raw)).toBeNull();
  });

  it('drops malformed elements one by one', () => {
    const parsed = parseSession(
      JSON.stringify({
        ...v1,
        version: 2,
        reason: 'stop',
        events: [
          event(1),
          42,
          null,
          { id: 'x' },
          { ...event(2), type: 'nope' },
          { ...event(3), timestamp: 'late' },
          event(4),
        ],
        performance: [sample(1), { timestamp: 1 }, 'x'],
        network: [request(1), { id: 'n' }],
        screens: [screen('Home'), { screen: 7 }],
      }),
    );
    expect(parsed?.events.map((e) => e.id)).toEqual(['e1', 'e4']);
    expect(parsed?.performance).toHaveLength(1);
    expect(parsed?.network).toHaveLength(1);
    expect(parsed?.screens).toHaveLength(1);
    expect(parsed?.reason).toBe('stop');
  });

  it('ignores unknown top-level keys and an unknown reason', () => {
    const parsed = parseSession(
      JSON.stringify({
        ...v1,
        version: 2,
        reason: 'weird',
        futureSlice: [1, 2],
        x: 1,
      }),
    );
    expect(parsed?.reason).toBe('unknown');
    expect(parsed).not.toHaveProperty('futureSlice');
  });

  it('reads a save without logs as no logs, not as an empty list', () => {
    expect(parseSession(JSON.stringify(v1))?.logs).toBeUndefined();
    expect(
      parseSession(JSON.stringify({ ...v1, version: 2 }))?.logs,
    ).toBeUndefined();
    const empty = parseSession(JSON.stringify({ ...v1, version: 2, logs: [] }));
    expect(empty?.logs).toEqual([]);
  });

  it('exposes logs on a version 2 save only', () => {
    const parsed = roundTrip(input({ logs: [logLine(1)] }));
    expect(parsed && toPersistedSession(parsed)?.logs).toHaveLength(1);
    const old = parseSession(JSON.stringify(v1));
    expect(old && toPersistedSession(old)).not.toHaveProperty('logs');
  });

  it('drops malformed log lines and strips the text of a hand-edited info line', () => {
    const parsed = parseSession(
      JSON.stringify({
        ...v1,
        version: 2,
        logs: [
          logLine(1),
          7,
          { id: 'x' },
          { ...logLine(2), level: 'trace' },
          { ...logLine(3), seq: 'one' },
          { ...logLine(4), level: 'info', message: 'SENT_INFO_TEXT' },
        ],
      }),
    );
    expect(parsed?.logs?.map((l) => l.id)).toEqual(['l1', 'l4']);
    expect(JSON.stringify(parsed)).not.toContain('SENT_INFO_TEXT');
  });

  it('scrubs a 0.3.x save written before scrubbing existed', () => {
    const parsed = parseSession(
      JSON.stringify({
        ...v1,
        events: [
          event(1, {
            type: 'network',
            label: 'GET /orders/0123456789abcdef0123456789abcdef',
            data: {
              url: 'https://u:SENT_PASS@h.example/o?token=SENT_QUERY#access_token=SENT_FRAG',
              status: 200,
            },
          }),
          event(2, {
            type: 'error',
            label: 'password=SENT_PW and Bearer SENT_BEARER_TOKEN12345',
            data: { source: 'console', payload: 'SENT_PAYLOAD' },
          }),
          event(3, {
            type: 'action',
            data: { payload: { card: 'SENT_CARD' } },
          }),
        ],
      }),
    );
    expect(JSON.stringify(parsed)).not.toMatch(/SENT_|0123456789abcdef/);
    expect(parsed?.events[2]?.data).toBeUndefined();
  });
});
