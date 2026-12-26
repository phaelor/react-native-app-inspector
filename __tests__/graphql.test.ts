import { AppInspector } from '../src/core';
import type { NativeMetricsProvider } from '../src/core';
import type { NativeNetworkEvent, NetworkGraphqlInfo } from '../src/core/types';
import {
  annotate,
  graphqlDetails,
  operationLabel,
  scanOperation,
} from '../src/modules/network/graphql';

const post = (requestBody: unknown, url = 'https://api.example.com/graphql') =>
  scanOperation({ method: 'POST', url, requestBody });
const get = (url: string) => scanOperation({ method: 'GET', url });

describe('scanOperation', () => {
  describe('R1 JSON POST with a query', () => {
    it.each([
      [
        'query GetCart { cart { id } }',
        { type: 'query', name: 'GetCart', field: 'cart' },
      ],
      [
        'mutation  Save($a: Int = 1) { save(a: $a) { ok } }',
        { type: 'mutation', name: 'Save', field: 'save' },
      ],
      [
        'subscription OnMsg { msg }',
        { type: 'subscription', name: 'OnMsg', field: 'msg' },
      ],
      ['{ viewer { id } }', { type: 'query', field: 'viewer' }],
      ['query { me }', { type: 'query', field: 'me' }],
      [
        '# note\n  query   Q\n@dir(a: "}") { x: realField }',
        { type: 'query', name: 'Q', field: 'realField' },
      ],
      ['query Q { ...F } fragment F on T { a }', { type: 'query', name: 'Q' }],
      [
        'fragment F on T { a } query Q { b }',
        { type: 'query', name: 'Q', field: 'b' },
      ],
      [
        'query Q($s: String = "}{ \\" }") { a }',
        { type: 'query', name: 'Q', field: 'a' },
      ],
      [
        'query Q(\n  $s: String = """ } """) { a }',
        { type: 'query', name: 'Q', field: 'a' },
      ],
    ])('%j', (query, expected) => {
      expect(post({ query })).toEqual({ ...expected, count: 1 });
    });

    it('has no field when the selection starts with a spread', () => {
      expect(post({ query: 'query Q { ...F }' })).toEqual({
        type: 'query',
        name: 'Q',
        count: 1,
      });
    });
  });

  describe('R2 operationName', () => {
    it('ignores an operationName that is not a GraphQL name', () => {
      const extensions = { persistedQuery: { sha256Hash: 'a'.repeat(64) } };
      expect(
        post({ operationName: 'eyJhbGciOi.eyJzdWIi.sig', extensions }),
      ).toEqual({ count: 1, persisted: true });
    });

    it('picks the named operation of a document with several', () => {
      expect(
        post({
          query: 'query A { a } mutation B { b }',
          operationName: 'B',
        }),
      ).toEqual({ type: 'mutation', name: 'B', field: 'b', count: 1 });
    });

    it('names an anonymous operation', () => {
      expect(post({ query: '{ a }', operationName: 'Named' })).toEqual({
        type: 'query',
        name: 'Named',
        field: 'a',
        count: 1,
      });
    });

    it('ignores an operationName that is not a name', () => {
      expect(post({ query: '{ a }', operationName: 'a b; drop' })).toEqual({
        type: 'query',
        field: 'a',
        count: 1,
      });
    });

    it('caps a long name', () => {
      const info = post({ query: `query ${'N'.repeat(500)} { a }` });
      expect(info?.name).toHaveLength(80);
    });
  });

  describe('R3 batch', () => {
    it('counts the operations and names the first', () => {
      expect(
        post([
          { query: 'query A { a }' },
          { query: 'query B { b }' },
          { query: 'mutation C { c }' },
        ]),
      ).toEqual({ type: 'query', name: 'A', field: 'a', count: 3 });
    });

    it('is not GraphQL when one item is not an operation', () => {
      expect(post([{ query: 'query A { a }' }, { id: 1 }])).toBeUndefined();
      expect(post([])).toBeUndefined();
    });
  });

  describe('R4 persisted query', () => {
    const extensions = {
      persistedQuery: { version: 1, sha256Hash: 'ab'.repeat(32) },
    };

    it('is recognised without the query text', () => {
      expect(post({ operationName: 'GetCart', extensions })).toEqual({
        name: 'GetCart',
        count: 1,
        persisted: true,
      });
      expect(post({ extensions })).toEqual({ count: 1, persisted: true });
    });

    it('is a normal operation when the text is sent too', () => {
      expect(post({ query: '{ a }', extensions })).toEqual({
        type: 'query',
        field: 'a',
        count: 1,
      });
    });

    it('never keeps the hash', () => {
      expect(JSON.stringify(post({ extensions }))).not.toContain('abab');
    });

    it('is recognised on a GET', () => {
      const ext = encodeURIComponent(JSON.stringify(extensions));
      expect(
        get(`https://a.com/g?operationName=GetCart&extensions=${ext}`),
      ).toEqual({ name: 'GetCart', count: 1, persisted: true });
    });
  });

  describe('R5 GET', () => {
    it('reads query and operationName from the URL', () => {
      const query = encodeURIComponent('query Q { a }');
      expect(
        get(`https://a.com/g?x=1&query=${query}&operationName=Q#frag`),
      ).toEqual({
        type: 'query',
        name: 'Q',
        field: 'a',
        count: 1,
      });
    });

    it('treats + as a space and survives a bad escape', () => {
      expect(get('https://a.com/g?query=query+Q+%7B+a+%7D')).toMatchObject({
        name: 'Q',
      });
      expect(get('https://a.com/g?query=%E0%A4%A')).toBeUndefined();
    });

    it('has nothing to scan without a query string', () => {
      expect(get('https://a.com/graphql')).toBeUndefined();
    });
  });

  describe('R6 multipart upload', () => {
    const operations = JSON.stringify({
      query: 'mutation Up($file: Upload!) { up(file: $file) }',
      variables: { file: null },
    });
    const form = [
      '--b',
      'Content-Disposition: form-data; name="operations"',
      '',
      operations,
      '--b',
      'Content-Disposition: form-data; name="map"',
      '',
      '{"0":["variables.file"]}',
      '--b',
      'Content-Disposition: form-data; name="0"; filename="a.png"',
      '',
      '[file]',
      '--b--',
    ].join('\r\n');

    it('is flagged as an upload', () => {
      expect(post(form)).toEqual({
        type: 'mutation',
        name: 'Up',
        field: 'up',
        count: 1,
        upload: true,
      });
    });

    it('needs both operations and map', () => {
      expect(post(form.replace('name="map"', 'name="other"'))).toBeUndefined();
    });

    it('does not see the JS-path FormData placeholder', () => {
      expect(post('[FormData]')).toBeUndefined();
    });
  });

  describe('R7 everything else', () => {
    const persisted = { persistedQuery: { sha256Hash: 'f00dcafe' } };

    it.each([
      ['search body', { query: 'red shoes', page: 2 }],
      ['query word only', { query: 'query' }],
      ['query with junk after the name', { query: 'query foo bar' }],
      ['sql', { query: 'select * from users where id = 1' }],
      ['not a string', { query: { match: 'a' } }],
      ['no query', { id: 1 }],
      ['plain object', 'hello'],
      ['null', null],
      ['number', 7],
      ['fragments only', { query: 'fragment F on T { a }' }],
      ['unclosed header', { query: 'query Q(' }],
      ['bad directive', { query: 'query Q @ { a }' }],
      ['JSON filter', { query: '{"a":1}' }],
      ['empty braces', { query: '{}' }],
      ['comparison in braces', { query: '{ price > 5 }' }],
      ['value after a colon', { query: '{ price: 5 }' }],
      ['null query with a hash', { query: null, extensions: persisted }],
      ['object query with a hash', { query: { a: 1 }, extensions: persisted }],
    ])('%s', (_label, body) => {
      expect(post(body)).toBeUndefined();
    });

    it.each(['{"match":"x"}', '{}', '{ price > 5 }'])('GET %s', (query) => {
      expect(
        get(`https://a.com/search?query=${encodeURIComponent(query)}`),
      ).toBeUndefined();
    });

    it('ignores other methods and plain GET URLs', () => {
      const requestBody = { query: '{ a }' };
      expect(
        scanOperation({ method: 'PUT', url: 'https://a.com/g', requestBody }),
      ).toBeUndefined();
      expect(get('https://a.com/search?query=red+shoes')).toBeUndefined();
    });
  });

  it.each([
    ['{ ...F }', undefined],
    ['{ a @include(if: true) }', 'a'],
    ['{ a(id: 1) { b } }', 'a'],
    ['{ x: a, b }', 'a'],
    ['{ a', 'a'],
  ])('takes %j for a query', (query, field) => {
    expect(post({ query })).toEqual({
      type: 'query',
      count: 1,
      ...(field !== undefined && { field }),
    });
  });

  it.each([
    'query Q { # a\tnote } here\n a }',
    '# first\tnote\nquery Q { a }',
    'query Q { a } # last\tnote',
    '# note\rquery Q { a }',
  ])('ends a comment only at a line break: %j', (query) => {
    expect(post({ query })).toEqual({
      type: 'query',
      name: 'Q',
      field: 'a',
      count: 1,
    });
  });

  it.each(['query', 'query B', 'query B @', 'junk', '{"a":1}'])(
    'keeps the operation before a broken one: %s',
    (rest) => {
      expect(post({ query: `query A { a } ${rest}` })?.name).toBe('A');
    },
  );

  it('does not look past the scan limit', () => {
    expect(
      post({ query: `${' '.repeat(70_000)}query Q { a }` }),
    ).toBeUndefined();
  });

  it('keeps a document cut at the scan limit', () => {
    const filler = ' '.repeat(70_000);
    expect(post({ query: `query Big { a ${filler} }` })).toMatchObject({
      name: 'Big',
      field: 'a',
    });
  });

  it('is linear on pathological documents', () => {
    const inputs = [
      `query Q(${'('.repeat(60_000)}`,
      `query Q { ${'{'.repeat(60_000)}`,
      `query Q { ${'"'.repeat(60_000)}`,
      `query Q { ${'"""'.repeat(20_000)}`,
      `${'query Q { a } '.repeat(5_000)}`,
      `${'#'.repeat(60_000)}`,
      `query Q @${'a'.repeat(60_000)}`,
      `${'fragment F on T { a } '.repeat(3_000)}`,
    ];
    for (const query of inputs) {
      const started = Date.now();
      post({ query });
      expect(Date.now() - started).toBeLessThan(500);
    }
  });

  it('ignores an operationName that carries a token', () => {
    const info = post({
      query: 'query Q { a }',
      operationName: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789',
    });
    expect(info?.name).toBe('Q');
  });
});

describe('annotate', () => {
  const info: NetworkGraphqlInfo = { type: 'query', name: 'Q', count: 1 };

  it('counts the errors of a response', () => {
    expect(
      annotate(info, {
        data: null,
        errors: [
          { message: 'a', extensions: { code: 'UNAUTHENTICATED' } },
          { message: 'b' },
        ],
      }),
    ).toEqual({ ...info, errors: 2, errorCode: 'UNAUTHENTICATED' });
  });

  it.each([
    { message: 'PersistedQueryNotSupported' },
    { message: 'x', extensions: { code: 'PERSISTED_QUERY_NOT_SUPPORTED' } },
  ])('does not count a refused persisted query: %j', (error) => {
    const responseBody = { errors: [error] };
    expect(annotate(info, responseBody)).toEqual(info);
    expect(
      graphqlDetails(
        { method: 'POST', url: 'https://a.com/g', responseBody },
        info,
      ).message,
    ).toBeUndefined();
  });

  it('does not take a sentence for an error code', () => {
    expect(
      annotate(info, {
        errors: [
          { message: 'a', extensions: { code: 'Please sign in: expired' } },
        ],
      }),
    ).toEqual({ ...info, errors: 1 });
  });

  it('leaves a clean response and a missing body alone', () => {
    expect(annotate(info, { data: { a: 1 } })).toEqual(info);
    expect(annotate(info, undefined)).toBe(info);
    expect(annotate(info, '<html>')).toBe(info);
    expect(annotate(undefined, { errors: [{ message: 'x' }] })).toBeUndefined();
  });

  it('is the same on the second delivery of the body', () => {
    const body = { errors: [{ message: 'x' }, { message: 'y' }] };
    const once = annotate(info, body);
    const twice = annotate(once, body);
    expect(twice).toEqual(once);
    expect(twice?.errors).toBe(2);
  });

  it('drops errors that a later body does not have', () => {
    const failed = annotate(info, { errors: [{ message: 'x' }] });
    expect(annotate(failed, { data: {} })).toEqual(info);
  });

  it('sums the errors of a batch response', () => {
    expect(
      annotate({ ...info, count: 3 }, [
        { data: {} },
        { errors: [{ message: 'a' }] },
        { errors: [{ message: 'b' }, { message: 'c' }] },
      ]),
    ).toMatchObject({ errors: 3 });
  });

  describe('persisted query miss', () => {
    const persisted: NetworkGraphqlInfo = { count: 1, persisted: true };

    it('is not an error by message or by code', () => {
      expect(
        annotate(persisted, {
          errors: [{ message: 'PersistedQueryNotFound' }],
        }),
      ).toEqual(persisted);
      expect(
        annotate(persisted, {
          errors: [
            { message: 'x', extensions: { code: 'PERSISTED_QUERY_NOT_FOUND' } },
          ],
        }),
      ).toEqual(persisted);
    });

    it('does not hide another error next to it', () => {
      expect(
        annotate(persisted, {
          errors: [
            { message: 'PersistedQueryNotFound' },
            { message: 'boom', extensions: { code: 'INTERNAL' } },
          ],
        }),
      ).toEqual({ ...persisted, errors: 1, errorCode: 'INTERNAL' });
    });
  });
});

describe('operationLabel', () => {
  it.each([
    [{ type: 'query', name: 'GetCart', count: 1 }, 'query GetCart'],
    [{ type: 'mutation', field: 'save', count: 1 }, 'mutation save'],
    [{ type: 'query', name: 'A', count: 3 }, 'query A +2'],
    [{ persisted: true, name: 'GetCart', count: 1 }, 'persisted GetCart'],
    [{ persisted: true, count: 1 }, 'persisted query'],
    [{ count: 1 }, 'GraphQL'],
  ] as Array<[NetworkGraphqlInfo, string]>)('%j', (info, label) => {
    expect(operationLabel(info)).toBe(label);
  });
});

describe('recording', () => {
  const query = 'query GetCart { cart { id } }';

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

  const event = (extra: Partial<NativeNetworkEvent>): NativeNetworkEvent => ({
    method: 'POST',
    url: 'https://api.example.com/graphql',
    status: 200,
    startedAt: Date.now(),
    durationMs: 20,
    ...extra,
  });

  it('annotates native entries from request and response', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure();
    AppInspector.start();
    provider.emit(
      event({
        requestBody: JSON.stringify({ query }),
        responseBody: JSON.stringify({
          errors: [{ message: 'no', extensions: { code: 'FORBIDDEN' } }],
        }),
      }),
    );
    provider.emit(event({ url: 'https://api.example.com/x' }));
    const [graphql, plain] = AppInspector.getState().network;
    expect(graphql?.graphql).toEqual({
      type: 'query',
      name: 'GetCart',
      field: 'cart',
      count: 1,
      errors: 1,
      errorCode: 'FORBIDDEN',
    });
    expect(plain).not.toHaveProperty('graphql');
  });

  it('adds nothing when bodies are not captured', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure({ network: { captureBodies: false } });
    AppInspector.start();
    provider.emit(event({ requestBody: JSON.stringify({ query }) }));
    expect(AppInspector.getState().network[0]).not.toHaveProperty('graphql');
    AppInspector.configure();
  });

  it('names a GET without bodies, so that its query is not saved', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure({ network: { captureBodies: false } });
    AppInspector.start();
    const text = 'query Login { login(password: "hunter2") { id } }';
    provider.emit(
      event({
        method: 'GET',
        url: `https://api.example.com/graphql?query=${encodeURIComponent(text)}`,
      }),
    );
    expect(AppInspector.getState().network[0]?.graphql?.name).toBe('Login');
    expect(JSON.stringify(AppInspector.getState().timeline)).not.toContain(
      'hunter2',
    );
    AppInspector.configure();
  });

  it('reads a flagged handshake as a socket URL without its headers', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure({ network: { captureHeaders: false } });
    AppInspector.start();
    const url = 'https://h.example.com/ws?ticket=abc123XYZsecret';
    provider.emit(event({ method: 'GET', url, status: 401, upgrade: true }));
    expect(AppInspector.getState().network[0]?.url).toBe(
      'https://h.example.com/ws?ticket=[redacted]',
    );
    AppInspector.configure();
  });

  describe('JS path with a late response body', () => {
    class FakeXhr {
      status = 200;
      responseType = 'blob';
      response: unknown = {};
      private listeners: Record<string, Array<() => void>> = {};
      open(_method: string, _url: string): void {}
      send(_body?: unknown): void {}
      setRequestHeader(): void {}
      getAllResponseHeaders(): string {
        return '';
      }
      addEventListener(type: string, cb: () => void): void {
        (this.listeners[type] ??= []).push(cb);
      }
      finish(): void {
        (this.listeners.loadend ?? []).forEach((cb) => cb());
      }
    }
    const readers: FakeReader[] = [];
    class FakeReader {
      result: string | null = null;
      onloadend: (() => void) | null = null;
      constructor() {
        readers.push(this);
      }
      readAsText(): void {}
      deliver(text: string): void {
        this.result = text;
        this.onloadend?.();
      }
    }
    const g = globalThis as { XMLHttpRequest?: unknown; FileReader?: unknown };
    let originalXhr: unknown;
    let originalReader: unknown;

    beforeEach(() => {
      originalXhr = g.XMLHttpRequest;
      originalReader = g.FileReader;
      g.XMLHttpRequest = FakeXhr;
      g.FileReader = FakeReader;
      readers.length = 0;
    });
    afterEach(() => {
      g.XMLHttpRequest = originalXhr;
      g.FileReader = originalReader;
    });

    it('annotates the entry when the body arrives, once however often', () => {
      AppInspector.configure();
      AppInspector.start();
      const xhr = new FakeXhr();
      xhr.open('POST', 'https://api.example.com/graphql');
      xhr.send(JSON.stringify({ query }));
      xhr.finish();

      expect(AppInspector.getState().network[0]?.graphql).toEqual({
        type: 'query',
        name: 'GetCart',
        field: 'cart',
        count: 1,
      });

      const body = JSON.stringify({ errors: [{ message: 'x' }] });
      readers[0]?.deliver(body);
      readers[0]?.deliver(body);
      expect(AppInspector.getState().network[0]?.graphql?.errors).toBe(1);
    });
  });
});

describe('graphqlDetails', () => {
  it('reads the hash of a GET and the first error that is not a miss', () => {
    const hash = 'f00dcafe'.repeat(8);
    const ext = encodeURIComponent(
      JSON.stringify({ persistedQuery: { sha256Hash: hash } }),
    );
    const entry = {
      method: 'GET',
      url: `https://a.com/g?operationName=Q&extensions=${ext}`,
      requestBody: undefined,
      responseBody: {
        errors: [{ message: 'PersistedQueryNotFound' }, { message: 'boom' }],
      },
    };
    expect(
      graphqlDetails(entry, { count: 1, persisted: true, errors: 1 }),
    ).toEqual({ hash: 'f00dcafe', message: 'boom' });
  });

  it.each([0, 186])('masks a token %d characters into the message', (at) => {
    const secret = 'SENTINELabcdefghijklmnopqrstuvwxyz0123456789';
    const { message } = graphqlDetails(
      {
        method: 'POST',
        url: 'https://a.com/g',
        responseBody: {
          errors: [{ message: `${'x '.repeat(at / 2)}Bearer ${secret}` }],
        },
      },
      { count: 1, errors: 1 },
    );
    expect(message).toContain('Bearer');
    expect(message).not.toContain('SENT');
    expect(message?.length).toBeLessThanOrEqual(200);
  });

  it('has no hash or message when there is nothing to show', () => {
    expect(
      graphqlDetails(
        { method: 'POST', url: 'https://a.com/g', requestBody: {} },
        { count: 1 },
      ),
    ).toEqual({ hash: undefined, message: undefined });
  });
});
