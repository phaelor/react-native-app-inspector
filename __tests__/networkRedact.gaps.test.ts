import { AppInspector } from '../src/core';
import type { NativeMetricsProvider } from '../src/core';
import type { NativeNetworkEvent } from '../src/core/types';
import {
  mapMultipart,
  REDACTED,
  redactHeaders,
  redactJsonText,
  redactUrl,
  sanitizeBody,
  scrubPersistedUrl,
} from '../src/modules/network/redact';

const SECRET = 'hunter2-SENTINEL';

describe('natively cut JSON bodies (G1)', () => {
  it('masks a value cut in the middle', () => {
    const out = sanitizeBody(`{"user":"ann","password":"${SECRET.slice(0, 6)}`);
    expect(out).toBe('{"user":"ann","password":"[redacted]"');
    expect(String(out)).not.toContain('hunte');
  });

  it('masks a value cut right after the colon', () => {
    expect(sanitizeBody('{"user":"ann","password":')).toBe(
      '{"user":"ann","password":"[redacted]"',
    );
  });

  it('masks a value that is a cut object, whole or not', () => {
    const cut = sanitizeBody(`{"token":{"a":"${SECRET}","b":[1,2`);
    expect(String(cut)).not.toContain(SECRET);
    const whole = sanitizeBody(`{"token":{"a":"${SECRET}"},"id":7,"x":`);
    expect(whole).toBe('{"token":"[redacted]","id":7,"x":');
  });

  it('keeps going after an escaped quote in a secret value', () => {
    const out = String(
      sanitizeBody(`{"password":"ab\\"${SECRET}","id":1,"authorization":"B`),
    );
    expect(out).not.toContain(SECRET);
    expect(out).toContain('"id":1');
    expect(out).not.toContain('"B');
  });

  it('finds a secret key written with an escape', () => {
    const out = String(sanitizeBody(`{"pass\\u0077ord":"${SECRET}","a":"b`));
    expect(out).not.toContain(SECRET);
  });

  it('masks scalars and arrays under a secret key', () => {
    expect(redactJsonText('{"pin":1234,"x":1')).toBe(
      '{"pin":"[redacted]","x":1',
    );
    expect(redactJsonText('[{"secret":[1,2,3],"y":2},{"token":null')).toBe(
      '[{"secret":"[redacted]","y":2},{"token":"[redacted]"',
    );
  });

  it('keeps the whole body of a cut 40 KB payload but not its secret', () => {
    const filler = Array.from(
      { length: 800 },
      (_, i) => `"k${i}":"v${i}"`,
    ).join(',');
    const body = `{"items":{${filler}},"password":"${SECRET}`;
    const out = String(sanitizeBody(body, 1_000_000));
    expect(out).not.toContain(SECRET);
    expect(out).toContain('"k799":"v799"');
  });

  it('leaves text with nothing to mask as it was', () => {
    const body = '{"a":"b","c":[1,2,{"d":"e"';
    expect(redactJsonText(body)).toBe(body);
    expect(sanitizeBody(body)).toBe(body);
  });

  it('is linear on pathological input', () => {
    const inputs = [
      `{${'"a":"b\\'.repeat(9000)}`,
      `{"a":${'['.repeat(30000)}`,
      `{"password":"${'\\"'.repeat(30000)}`,
      `{${'"x"'.repeat(20000)}`,
      `{"password":${'{"password":'.repeat(5000)}`,
    ];
    for (const input of inputs) {
      const started = Date.now();
      redactJsonText(input);
      expect(Date.now() - started).toBeLessThan(500);
    }
  });

  it('still parses and redacts a whole JSON body as before', () => {
    expect(sanitizeBody('{"password":"x","a":1}')).toEqual({
      password: '[redacted]',
      a: 1,
    });
  });
});

describe('multipart bodies (G2)', () => {
  const crlf = (lines: string[]): string => lines.join('\r\n');
  const form = crlf([
    '--XyZ',
    'Content-Disposition: form-data; name="email"',
    '',
    'ann@example.com',
    '--XyZ',
    'Content-Disposition: form-data; name="password"',
    '',
    SECRET,
    '--XyZ',
    'Content-Disposition: form-data; name="avatar"; filename="me.png"',
    'Content-Type: image/png',
    '',
    'PNGDATA-SENTINEL',
    '--XyZ--',
    '',
  ]);

  it('masks secret fields and file contents, keeps the rest', () => {
    const out = String(sanitizeBody(form));
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain('PNGDATA-SENTINEL');
    expect(out).toContain('ann@example.com');
    expect(out).toContain('name="password"\r\n\r\n[redacted]\r\n--XyZ');
    expect(out).toContain('filename="me.png"');
    expect(out).toContain('[file]');
    expect(out.endsWith('--XyZ--\r\n')).toBe(true);
  });

  it('handles bare line feeds', () => {
    const out = String(sanitizeBody(form.replace(/\r\n/g, '\n')));
    expect(out).not.toContain(SECRET);
    expect(out).toContain('ann@example.com');
    expect(out).not.toContain('\r');
  });

  it('redacts secrets inside a JSON part (GraphQL upload operations)', () => {
    const body = crlf([
      '--b',
      'Content-Disposition: form-data; name="operations"',
      '',
      `{"query":"mutation U($file: Upload!){u(file:$file)}","variables":{"password":"${SECRET}","file":null}}`,
      '--b',
      'Content-Disposition: form-data; name="map"',
      '',
      '{"0":["variables.file"]}',
      '--b--',
    ]);
    const out = String(sanitizeBody(body));
    expect(out).not.toContain(SECRET);
    expect(out).toContain('mutation U');
    expect(out).toContain('{"0":["variables.file"]}');
  });

  it('masks a part cut at the size cap', () => {
    const cut = crlf([
      '--b',
      'Content-Disposition: form-data; name="a"',
      '',
      'one',
      '--b',
      'Content-Disposition: form-data; name="password"',
      '',
      SECRET.slice(0, 7),
    ]);
    const out = String(sanitizeBody(cut));
    expect(out).not.toContain('hunter');
    expect(out).toContain('one');
    const headerCut = `${cut.split('\r\n--b\r\n')[0]}\r\n--b\r\nContent-Disposition: form-data; name="pass`;
    expect(String(sanitizeBody(headerCut))).toContain('name="pass');
  });

  it('is not triggered by other text starting with dashes', () => {
    expect(mapMultipart('-- just a comment\nsecond line', (p) => p.value)).toBe(
      null,
    );
    expect(sanitizeBody('--help is not a flag here')).toBe(
      '--help is not a flag here',
    );
    expect(sanitizeBody('--- title ---\npassword=abc')).toBe(
      '--- title ---\npassword=abc',
    );
  });

  it('is linear on a body made of boundaries', () => {
    const body = `--b\r\n${'Content-Disposition: x\r\n'.repeat(80)}\r\n${'--b\r\n'.repeat(
      20000,
    )}`;
    const started = Date.now();
    sanitizeBody(body, 1_000_000);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('JSON in URLs (G3)', () => {
  it('redacts raw and encoded variables=', () => {
    const variables = `{"input":{"password":"${SECRET}","name":"ann"}}`;
    const raw = `https://api.example.com/graphql?query=%7Bme%7D&variables=${variables}`;
    const encoded = `https://api.example.com/graphql?variables=${encodeURIComponent(variables)}&x=1`;
    for (const url of [raw, encoded]) {
      const out = redactUrl(url);
      expect(out).not.toContain(SECRET);
      expect(decodeURIComponent(out)).toContain('"password":"[redacted]"');
      expect(decodeURIComponent(out)).toContain('"name":"ann"');
    }
    expect(redactUrl(encoded)).toContain('&x=1');
  });

  it('encodes the value again, so an & in it does not split it', () => {
    const url = (password: string): string =>
      `https://a.com/g?variables=${encodeURIComponent(`{"password":"${password}","q":"a&b=c"}`)}&x=1`;
    expect(redactUrl(url(SECRET))).toBe(url('[redacted]'));
  });

  it('redacts a cut JSON parameter', () => {
    const out = redactUrl(
      `https://api.example.com/g?variables=${encodeURIComponent(`{"token":"${SECRET.slice(0, 5)}`)}`,
    );
    expect(decodeURIComponent(out)).not.toContain('hunte');
  });

  it('leaves URLs with nothing secret byte for byte as they were', () => {
    const urls = [
      'https://a.com/g?variables=%7B%22id%22%3A1%7D&operationName=Q',
      'https://a.com/g?variables={"id":1}',
      'https://a.com/g?filter=[1,2,3]&q=a%20b',
      'https://a.com/g?variables=%7Bbroken',
    ];
    for (const url of urls) {
      expect(redactUrl(url)).toBe(url);
    }
  });

  it('applies to the persisted URL and to Location', () => {
    const url = `https://a.com/g?variables=${encodeURIComponent(`{"password":"${SECRET}"}`)}`;
    expect(scrubPersistedUrl(url)).not.toContain(SECRET);
    const headers = redactHeaders({ Location: url });
    expect(JSON.stringify(headers)).not.toContain(SECRET);
  });
});

describe('variables sent as a JSON string', () => {
  const inner = JSON.stringify({ password: SECRET, name: 'ann' });
  const request = { query: 'query A { a }', variables: inner };
  const part = (value: string): string =>
    `--b\r\nContent-Disposition: form-data; name="operations"\r\n\r\n${value}`;

  it.each([
    ['an object', request],
    ['JSON text', JSON.stringify(request)],
    ['a batch', JSON.stringify([{ query: '{ a }' }, request])],
    ['extensions', { query: '{ a }', extensions: inner }],
    ['a multipart part', `${part(JSON.stringify(request))}\r\n--b--`],
  ])('masks the secret in %s', (_label, body) => {
    const out = JSON.stringify(sanitizeBody(body));
    expect(out).not.toContain(SECRET);
    expect(out).toContain('ann');
  });

  it('does not change the body it was given', () => {
    const body = { variables: inner };
    sanitizeBody(body);
    expect(body.variables).toBe(inner);
  });

  it.each(['', '\n  '])('masks the whole string in a cut body (%j)', (pad) => {
    const cut = JSON.stringify({ query: '{ a }', variables: pad + inner });
    const out = String(sanitizeBody(cut.slice(0, cut.indexOf('SENTINEL'))));
    expect(out).toBe('{"query":"{ a }","variables":"[redacted]"');
  });

  it('masks a multipart JSON part cut at the size cap', () => {
    const out = String(
      sanitizeBody(
        part(
          `{"query":"mutation U { u }","variables":{"password":"${SECRET.slice(0, 5)}`,
        ),
      ),
    );
    expect(out).not.toContain('hunte');
    expect(out).toContain('mutation U');
  });

  it('leaves variables that are plain text', () => {
    expect(sanitizeBody({ variables: 'password' })).toEqual({
      variables: 'password',
    });
  });
});

describe('JSON in form bodies', () => {
  const variables = `{"password":"${SECRET}","name":"a&b c"}`;

  it('masks the secret and keeps the encoding', () => {
    expect(
      sanitizeBody(
        `query=%7Bme%7D&variables=${encodeURIComponent(variables)}&x=1`,
      ),
    ).toBe(
      `query=%7Bme%7D&variables=${encodeURIComponent('{"password":"[redacted]","name":"a&b c"}')}&x=1`,
    );
  });

  it('reads + as a space', () => {
    const out = sanitizeBody(
      `variables=+${encodeURIComponent(variables).replace(/%20/g, '+')}`,
    );
    expect(String(out)).not.toContain(SECRET);
  });

  it.each(['%2', '%', '%D0', '%E2%82'])('masks when cut at %s', (tail) => {
    const cut = encodeURIComponent(`{"name":"я","password":"${SECRET}`) + tail;
    expect(String(sanitizeBody(`a=1&variables=${cut}`))).not.toContain(SECRET);
    expect(redactUrl(`https://a.com/g?variables=${cut}`)).not.toContain(SECRET);
  });

  it.each([
    `query={me}&variables={"password": "${SECRET}"}`,
    `a=1&password=${SECRET}&b=x y`,
  ])('masks a form that is not encoded: %s', (body) => {
    const out = String(sanitizeBody(body));
    expect(out).toContain('[redacted]');
    expect(out).not.toContain(SECRET);
  });

  it.each(['a = b', 'see x=1 & y=2', '<a href="?token=1">x</a>', 'x=1\ny=2'])(
    'leaves other text as it was: %j',
    (body) => {
      expect(sanitizeBody(body)).toBe(body);
    },
  );

  it('leaves a form with nothing secret as it was', () => {
    const body = 'a=b+c&variables=%7B%22id%22%3A1%7D';
    expect(sanitizeBody(body)).toBe(body);
  });
});

describe('multipart headers of other clients', () => {
  it.each([
    'content-disposition: form-data; Name="password"',
    'Content-Disposition: form-data; name=password',
    "Content-Disposition: form-data; name='password'",
    'Content-Disposition: form-data; NAME = "password"',
  ])('masks the field of %s', (header) => {
    const out = String(
      sanitizeBody(`--b\r\n${header}\r\n\r\n${SECRET}\r\n--b--`),
    );
    expect(out).toContain('[redacted]');
    expect(out).not.toContain(SECRET);
  });

  it.each(['FileName="a.txt"', 'filename=a.txt', "filename*=UTF-8''a.txt"])(
    'hides the file of %s',
    (param) => {
      const out = String(
        sanitizeBody(
          `--b\r\nContent-Disposition: form-data; ${param}; name="doc"\r\n\r\n${SECRET}\r\n--b--`,
        ),
      );
      expect(out).toContain('[file]');
      expect(out).not.toContain(SECRET);
    },
  );

  it('allows line breaks before the first boundary', () => {
    const out = String(
      sanitizeBody(
        `\r\n--b\r\nContent-Disposition: form-data; name="password"\r\n\r\n${SECRET}\r\n--b--`,
      ),
    );
    expect(out).toContain('\r\n--b\r\n');
    expect(out).not.toContain(SECRET);
  });
});

describe('text past the size cap', () => {
  it('masks the kept part of an NDJSON body', () => {
    const line = `{"password":"${SECRET}","id":1}\n`;
    const out = String(sanitizeBody(line.repeat(1_000), 500));
    expect(out).not.toContain('hunte');
    expect(out).toContain('"id":1');
    expect(out).toMatch(/truncated/);
    expect(out.length).toBeLessThan(560);
  });

  it('masks a form cut inside an encoded value', () => {
    const start = `a=1&variables=${encodeURIComponent('{"password":"')}`;
    const body = `${start}${SECRET}${'x'.repeat(5_000)}`;
    const out = String(sanitizeBody(body, start.length + 6));
    expect(out).not.toContain('hunte');
    expect(out).toMatch(/truncated/);
  });

  it('scans only the part that is kept', () => {
    const line = `{"password":"${SECRET}","id":1}\n`;
    const kept = line.repeat(20).slice(0, 500);
    const out = String(sanitizeBody(line.repeat(1_000), 500));
    expect(out.match(/"id":1/g)).toHaveLength(
      kept.match(/"id":1/g)?.length ?? 0,
    );
  });
});

describe('through the capture paths', () => {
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

  it('redacts a cut request body, a multipart form and a JSON URL from native', () => {
    const provider = makeProvider();
    AppInspector.setNativeMetricsProvider(provider);
    AppInspector.configure();
    AppInspector.start();
    provider.emit({
      method: 'POST',
      url: `https://api.example.com/g?variables=${encodeURIComponent(`{"password":"${SECRET}"}`)}`,
      status: 200,
      startedAt: Date.now(),
      durationMs: 10,
      requestBody: `{"password":"${SECRET.slice(0, 6)}`,
      responseBody: `--b\r\nContent-Disposition: form-data; name="token"\r\n\r\n${SECRET}\r\n--b--`,
    });
    const [entry] = AppInspector.getState().network;
    expect(JSON.stringify(entry)).not.toContain(SECRET);
    expect(JSON.stringify(entry)).not.toContain('hunte');
    expect(entry?.requestBody).toBe('{"password":"[redacted]"');
  });
});

describe('tokens under an ordinary key', () => {
  const JWT_TEXT = `eyJhbGciOiJIUzI1NiJ9.${SECRET}abcdef.sig12345`;
  const bearer = `Bearer ${SECRET}12345678`;

  it.each([
    ['parsed JSON', `{"note":"${bearer}","list":["${JWT_TEXT}"]}`],
    ['cut JSON', `{"note":"${bearer}","jot":"${JWT_TEXT}","x":`],
    ['variables sent as text', `{"variables":"{\\"note\\":\\"${bearer}\\"}"}`],
    [
      'multipart',
      `--b\r\nContent-Disposition: form-data; name="note"\r\n\r\n${bearer}\r\n--b--`,
    ],
    ['form', `a=1&note=${JWT_TEXT}`],
    ['plain text', `sent ${bearer} and ${JWT_TEXT}`],
  ])('masks Bearer text and JWTs in %s', (_name, body) => {
    const out = JSON.stringify(sanitizeBody(body));
    expect(out).toContain(REDACTED);
    expect(out).not.toContain(SECRET);
  });

  it('masks them in an object body without changing it', () => {
    const body = { note: bearer, id: 7 };
    expect(sanitizeBody(body)).toEqual({ note: `Bearer ${REDACTED}`, id: 7 });
    expect(body.note).toBe(bearer);
  });

  it.each(['Bearer ', 'eyJ', 'eyJaaaaaa.', ' eyJaaaaaa.', '-'])(
    'stays linear on a body of repeated %j',
    (piece) => {
      const body = piece.repeat(Math.ceil(300_000 / piece.length));
      const start = Date.now();
      sanitizeBody({ note: body }, 1_000_000);
      expect(Date.now() - start).toBeLessThan(500);
    },
  );

  it('leaves ordinary values alone', () => {
    const body = {
      plan: 'Basic Subscription',
      text: 'the bearer of bad news',
      version: '1.2.3',
    };
    expect(sanitizeBody(body)).toEqual(body);
  });
});
