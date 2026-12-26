import {
  REDACTED,
  redactBounded,
  redactUrlLike,
  scrubText,
} from '../src/modules/network/redact';
import { describeHostileInputs } from './support/hostileInputs';

describeHostileInputs('redactBounded', (value) => {
  const out = redactBounded(value);
  // The output must be serializable as is.
  JSON.stringify(out);
  return out;
});

describe('redactBounded', () => {
  it('keeps small plain data as is', () => {
    expect(
      redactBounded({ a: 1, b: ['x', true, null], c: { d: 'e' } }),
    ).toEqual({
      a: 1,
      b: ['x', true, null],
      c: { d: 'e' },
    });
  });

  it('replaces the value of secret keys without reading it', () => {
    const read = jest.fn(() => 'hunter2');
    const input = { user: 'a', nested: { api_key: 'k', Authorization: 'x' } };
    Object.defineProperty(input, 'password', { enumerable: true, get: read });
    expect(redactBounded(input)).toEqual({
      user: 'a',
      nested: { api_key: REDACTED, Authorization: REDACTED },
      password: REDACTED,
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('prints an accessor as [Getter] and never calls it', () => {
    const getter = jest.fn(() => 'secret value');
    const input = {};
    Object.defineProperty(input, 'lazy', { enumerable: true, get: getter });
    expect(redactBounded(input)).toEqual({ lazy: '[Getter]' });
    expect(getter).not.toHaveBeenCalled();
  });

  it('never calls toString, valueOf or toJSON', () => {
    const calls: string[] = [];
    const input = {
      toString: () => calls.push('toString'),
      valueOf: () => calls.push('valueOf'),
      toJSON: () => calls.push('toJSON'),
    };
    redactBounded(input);
    redactBounded([input]);
    expect(calls).toEqual([]);
  });

  it('keeps a __proto__ key as data and does not touch the prototype', () => {
    const out = redactBounded(
      JSON.parse('{"__proto__":{"polluted":true},"a":1}'),
    ) as Record<string, unknown>;
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.keys(out)).toEqual(['__proto__', 'a']);
    expect(Object.getOwnPropertyDescriptor(out, '__proto__')?.value).toEqual({
      polluted: true,
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('marks a cycle but not a repeated reference', () => {
    const shared = { n: 1 };
    const loop: Record<string, unknown> = { shared };
    loop.again = shared;
    loop.self = loop;
    expect(redactBounded(loop)).toEqual({
      shared: { n: 1 },
      again: { n: 1 },
      self: '[circular]',
    });
  });

  it('stops at depth 4', () => {
    const deep = { a: { b: { c: { d: { e: 1 } } } } };
    expect(redactBounded(deep)).toEqual({
      a: { b: { c: { d: '[Object]' } } },
    });
    expect(redactBounded([[[[[1]]]]])).toEqual([[[['[Array]']]]]);
  });

  it('keeps 30 keys and 30 items and says there is more', () => {
    const keys: Record<string, number> = {};
    for (let index = 0; index < 50; index++) {
      keys[`k${index}`] = index;
    }
    const out = redactBounded(keys) as Record<string, unknown>;
    expect(Object.keys(out)).toHaveLength(31);
    expect(out['…']).toBe('more keys');

    const items = redactBounded(Array.from({ length: 45 }, (_, i) => i));
    expect(items).toHaveLength(31);
    expect((items as unknown[])[30]).toBe('…15 more');
  });

  it('stops after 200 nodes', () => {
    const wide = Array.from({ length: 30 }, () =>
      Array.from({ length: 30 }, () => 'x'),
    );
    const flat = JSON.stringify(redactBounded(wide));
    expect(flat).toContain('[truncated]');
    expect(flat.match(/"x"/g)?.length).toBeLessThan(200);
  });

  it('describes Error, Date, class instances and collections without reading them', () => {
    class Session {
      token = 'abc';
    }
    const date = new Date('2026-01-02T03:04:05.000Z');
    expect(
      redactBounded([
        new TypeError('bad thing'),
        date,
        new Date(NaN),
        new Session(),
        new Map([['k', 'v']]),
        new Uint8Array(4),
      ]),
    ).toEqual([
      'TypeError: bad thing',
      '2026-01-02T03:04:05.000Z',
      '[Invalid Date]',
      'Session {…}',
      'Map {…}',
      'Uint8Array {…}',
    ]);
  });

  it('describes primitives that JSON cannot carry', () => {
    expect(
      redactBounded([10n, Symbol('tag'), function named() {}, NaN, Infinity]),
    ).toEqual(['10n', 'Symbol(tag)', '[Function named]', 'NaN', 'Infinity']);
  });

  it('turns a throwing Proxy into [unreadable] and keeps its siblings', () => {
    const hostile = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error('trap');
        },
      },
    );
    expect(redactBounded({ before: 1, hostile, after: 2 })).toEqual({
      before: 1,
      hostile: '[unreadable]',
      after: 2,
    });
  });

  it('redacts string leaves', () => {
    const input = { line: 'Authorization: Bearer abc123def456' };
    expect(JSON.stringify(redactBounded(input))).not.toContain('abc123def456');
  });

  it('caps a long string leaf with the truncation suffix', () => {
    const out = redactBounded('a'.repeat(50_000)) as string;
    expect(out.length).toBeLessThan(2100);
    expect(out.endsWith('…[truncated]')).toBe(true);
  });

  it('stops scrubbing text once one value has used up its budget', () => {
    const secret = `password="ab SENTINEL9" ${'x'.repeat(20_000)}`;
    const out = redactBounded(Array.from({ length: 30 }, () => secret));
    expect(out).toHaveLength(30);
    expect((out as string[])[29]).toBe('…[truncated]');
    expect(JSON.stringify(out)).not.toContain('SENTINEL9');
  });
});

describe('scrubText', () => {
  it('redacts, then caps', () => {
    const out = scrubText(`token=abc123 ${'x'.repeat(5000)}`);
    expect(out).not.toContain('abc123');
    expect(out.endsWith('…[truncated]')).toBe(true);
    expect(scrubText('y'.repeat(50), 10)).toBe(`${'y'.repeat(10)}…[truncated]`);
  });
});

describe('redactUrlLike', () => {
  const jwt =
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r';

  it.each([
    [
      'https://user:pass@api.example.com/v1/items?id=5&token=abc#access_token=zzz',
      'https://[redacted]@api.example.com/v1/items?id=5&token=[redacted]#access_token=[redacted]',
    ],
    [
      'wss://ws.example.com/socket?api_key=k1&room=lobby',
      'wss://ws.example.com/socket?api_key=[redacted]&room=lobby',
    ],
    [
      `https://api.example.com/reset/${jwt}/confirm`,
      'https://api.example.com/reset/:id/confirm',
    ],
    [
      'https://a.example.com/u/123e4567-e89b-12d3-a456-426614174000/x',
      'https://a.example.com/u/:id/x',
    ],
    [
      'https://a.example.com/cb?next=https%3A%2F%2Fb.com%2Fcb%3Ftoken%3Dsecret',
      'https://a.example.com/cb?next=https%3A%2F%2Fb.com%2Fcb%3Ftoken%3D%5Bredacted%5D',
    ],
    [
      'https://a.example.com/users/42/posts',
      'https://a.example.com/users/42/posts',
    ],
    [
      'wss://tok3nValue@ws.example.com/live',
      'wss://[redacted]@ws.example.com/live',
    ],
    [
      'ws://10.0.0.2:9000/live/AbCdEfGhIjKlMnOpQrStUvWx12?sig=zz',
      'ws://10.0.0.2:9000/live/:id?sig=[redacted]',
    ],
  ])('scrubs %s', (input, expected) => {
    expect(redactUrlLike(input)).toBe(expected);
  });

  it('scrubs a scheme-less path, query and fragment', () => {
    expect(redactUrlLike(`/users/${jwt}/x?token=a&page=2#access_token=b`)).toBe(
      '/users/:id/x?token=[redacted]&page=2#access_token=[redacted]',
    );
  });

  it('caps its input and never throws', () => {
    const long = `https://a.example.com/${'p'.repeat(50_000)}`;
    expect(redactUrlLike(long).length).toBeLessThan(4200);
    expect(() =>
      redactUrlLike('%E0%A4%A://x?a=%E0%A4%A&token=1'),
    ).not.toThrow();
  });
});
