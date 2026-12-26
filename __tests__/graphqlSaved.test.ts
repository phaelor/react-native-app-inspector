import { AppInspector } from '../src/core';
import type { NativeMetricsProvider } from '../src/core';
import { sanitizeGraphqlInfo } from '../src/core/tracks';
import type {
  NativeNetworkEvent,
  NetworkGraphqlInfo,
  NetworkLogEntry,
  TimelineEvent,
} from '../src/core/types';
import {
  parseSession,
  serializeSession,
  type SessionInput,
} from '../src/modules/persistence/format';
import { Timeline } from '../src/modules/timeline';

const META = { savedAt: 1_700_000_000_000, reason: 'background' } as const;

function input(network: unknown[], events: TimelineEvent[] = []): SessionInput {
  return {
    session: 's',
    startedAt: 1,
    events,
    performance: [],
    network: network as NetworkLogEntry[],
    screens: [],
  };
}

function request(patch: Record<string, unknown> = {}): NetworkLogEntry {
  return {
    id: 'n1',
    method: 'POST',
    url: 'https://api.example.com/graphql',
    status: 200,
    startedAt: 2_000,
    durationMs: 40,
    ...patch,
  };
}

const roundTrip = (
  network: unknown[],
  events?: TimelineEvent[],
): ReturnType<typeof parseSession> =>
  parseSession(serializeSession(input(network, events), META));

describe('saved GraphQL metadata', () => {
  const info: NetworkGraphqlInfo = {
    type: 'query',
    name: 'GetCart',
    field: 'cart',
    count: 2,
    persisted: true,
    upload: true,
    errors: 3,
    errorCode: 'FORBIDDEN',
  };

  it('keeps the operation and the error count', () => {
    expect(
      roundTrip([request({ graphql: info })])?.network?.[0]?.graphql,
    ).toEqual(info);
  });

  it('does not write bodies, headers, hash or message', () => {
    const value = serializeSession(
      input([
        request({
          graphql: {
            ...info,
            message: 'SENTINEL-message',
            hash: 'SENTINEL-hash',
          },
          requestBody: {
            query: 'SENTINEL-query',
            variables: { a: 'SENTINEL' },
          },
          responseBody: { errors: [{ message: 'SENTINEL-error' }] },
          requestHeaders: { 'x-a': 'SENTINEL-header' },
        }),
      ]),
      META,
    );
    expect(value).not.toContain('SENTINEL');
  });

  it('drops the query string of a GraphQL GET', () => {
    const saved = roundTrip([
      request({
        method: 'GET',
        url: 'https://a.com/graphql?query=%7Bme%7D&variables=%7B%22id%22%3A7%7D#x',
        graphql: { type: 'query', field: 'me', count: 1 },
      }),
    ])?.network?.[0];
    expect(saved?.url).toBe('https://a.com/graphql');
  });

  it('keeps the query string of a request that is not GraphQL', () => {
    expect(
      roundTrip([request({ url: 'https://a.com/search?q=1' })])?.network?.[0]
        ?.url,
    ).toBe('https://a.com/search?q=1');
  });

  it('loads a 0.3.x network entry that has no graphql', () => {
    const saved = roundTrip([request()])?.network?.[0];
    expect(saved).toBeDefined();
    expect(saved).not.toHaveProperty('graphql');
  });

  const widest: NetworkGraphqlInfo = {
    type: 'subscription',
    name: 'n'.repeat(80),
    field: 'f'.repeat(80),
    count: 99,
    persisted: true,
    upload: true,
    errors: 12,
    errorCode: 'c'.repeat(64),
  };

  it('fits the entry budget at the widest', () => {
    const saved = roundTrip([
      request({
        id: 'i'.repeat(64),
        startedAt: 1_700_000_000_000.123,
        durationMs: 12_345.678_901_234,
        url: `https://api.example.com/${'p'.repeat(600)}`,
        graphql: widest,
      }),
    ])?.network?.[0];
    expect(saved?.graphql).toEqual(widest);
  });

  it('drops the operation, not the request, past the entry budget', () => {
    const saved = roundTrip([
      // JSON escapes each backslash, so the URL counts twice.
      request({
        url: `https://api.example.com/${'\\'.repeat(380)}`,
        graphql: widest,
      }),
    ])?.network?.[0];
    expect(saved?.url).toContain('https://api.example.com/');
    expect(saved).not.toHaveProperty('graphql');
  });

  it('keeps only identifiers as names and codes', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r';
    const prose = 'Please sign in again: token expired';
    const saved = roundTrip([
      request({
        graphql: {
          type: 'query',
          name: jwt,
          field: 'https://x.example/?a=1',
          count: 1,
          errors: 1,
          errorCode: prose,
        },
      }),
    ])?.network?.[0];
    expect(saved?.graphql).toEqual({ type: 'query', count: 1, errors: 1 });
    expect(JSON.stringify(saved)).not.toContain('eyJ');
    expect(JSON.stringify(saved)).not.toContain('expired');
    const long = roundTrip([
      request({
        graphql: { type: 'query', name: 'n'.repeat(500), count: 1 },
      }),
    ])?.network?.[0];
    expect(long?.graphql).toEqual({ type: 'query', count: 1 });
  });

  it('is stable across a second save', () => {
    const first = roundTrip([request({ graphql: info })]);
    expect(first && roundTrip(first.network ?? [])?.network).toEqual(
      first?.network,
    );
  });

  describe('sanitizeGraphqlInfo', () => {
    it.each([
      [null],
      ['x'],
      [{}],
      [{ count: 'two' }],
      [{ count: 0 }],
      [{ count: NaN }],
      [[]],
    ])('rejects %j', (raw) => {
      expect(sanitizeGraphqlInfo(raw)).toBeNull();
    });

    it('keeps only known fields of the right type', () => {
      expect(
        sanitizeGraphqlInfo({
          count: 2.7,
          type: 'nonsense',
          name: 5,
          persisted: 'yes',
          upload: false,
          errors: -1,
          extra: 'x',
        }),
      ).toEqual({ count: 2 });
    });

    it('drops a name that is not an identifier', () => {
      const out = sanitizeGraphqlInfo({
        count: 1,
        name: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789',
      });
      expect(out).toEqual({ count: 1 });
    });
  });
});

describe('Timeline operation events', () => {
  const make = () =>
    new Timeline({
      now: () => 1_000,
      idFactory: () => 'id',
      slowNetworkMs: 1000,
    });
  const base = {
    method: 'POST',
    url: 'https://api.example.com/graphql',
    status: 200,
    durationMs: 20,
  };

  it('names the operation and marks a failed one as an error', () => {
    const timeline = make();
    const ok = timeline.trackNetwork(base, {
      label: 'query GetCart',
      failed: false,
    });
    const failed = timeline.trackNetwork(base, {
      label: 'query GetCart',
      failed: true,
    });
    expect(ok).toMatchObject({
      label: 'POST query GetCart',
      severity: 'info',
      data: { url: base.url, status: 200 },
    });
    expect(failed.severity).toBe('error');
  });

  it('keeps the old label and data without an operation', () => {
    expect(make().trackNetwork(base)).toMatchObject({
      label: 'POST /graphql',
      data: { url: base.url, status: 200 },
    });
  });

  it('keeps an operation label whole when it is saved', () => {
    const event = make().trackNetwork(
      { ...base, url: 'https://api.example.com/graphql' },
      { label: 'query GetCart +1', failed: false },
    );
    const saved = roundTrip([], [event])?.events[0];
    expect(saved?.label).toBe('POST query GetCart +1');
  });

  it('keeps an operation name that looks like an opaque id', () => {
    const label = 'query a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
    const event = make().trackNetwork(base, { label, failed: false });
    expect(roundTrip([], [event])?.events[0]?.label).toBe(`POST ${label}`);
  });

  it('still scrubs a path token in a plain network label', () => {
    const event = make().trackNetwork({
      ...base,
      url: 'https://a.com/cb/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc_def-ghi',
    });
    const saved = roundTrip([], [event])?.events[0];
    expect(saved?.label).not.toContain('eyJhbGci');
  });
});

describe('recording through the controller', () => {
  function makeProvider(): NativeMetricsProvider & {
    emit: (event: NativeNetworkEvent) => void;
  } {
    let handler: ((event: NativeNetworkEvent) => void) | null = null;
    return {
      isAvailable: () => false,
      start: jest.fn(),
      stop: jest.fn(),
      getLatest: () => ({ uiFps: 0, usedMemoryMb: 0, cpuPercent: 0 }),
      getProcessStartTime: () => Promise.resolve(undefined),
      watchNextFrame: () => Promise.resolve(null),
      supportsNetworkCapture: () => true,
      startNetworkCapture: jest.fn((onEntry) => {
        handler = onEntry;
      }),
      stopNetworkCapture: jest.fn(),
      emit: (event) => handler?.(event),
    };
  }

  afterEach(() => {
    AppInspector.stop();
    AppInspector.setNativeMetricsProvider(null);
    AppInspector.clear();
  });

  it('puts the operation on the timeline, without the GET query', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure();
    AppInspector.start();
    provider.emit({
      method: 'GET',
      url: `https://api.example.com/graphql?query=${encodeURIComponent('query GetCart { cart }')}&variables=%7B%22id%22%3A7%7D`,
      status: 200,
      startedAt: Date.now(),
      durationMs: 20,
      responseBody: JSON.stringify({ errors: [{ message: 'no' }] }),
    });
    const event = AppInspector.getTimeline()
      .getEvents()
      .find((e) => e.type === 'network');
    expect(event?.label).toBe('GET query GetCart');
    expect(event?.severity).toBe('error');
    expect(event?.data?.url).toBe('https://api.example.com/graphql');
  });

  it('keeps the GET query out of the slowest URL of a screen', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure();
    AppInspector.start();
    AppInspector.trackNavigation('Cart');
    provider.emit({
      method: 'GET',
      url: `https://api.example.com/graphql?query=${encodeURIComponent('query SENTINEL { cart }')}&variables=%7B%22id%22%3A%22SENTINEL%22%7D`,
      status: 200,
      startedAt: Date.now(),
      durationMs: 9_000,
    });
    const profiles = JSON.stringify(AppInspector.getState().screens);
    expect(profiles).toContain('https://api.example.com/graphql');
    expect(profiles).not.toContain('SENTINEL');
  });
});
