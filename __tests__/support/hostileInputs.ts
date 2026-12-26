/**
 * Values an app can hand to a capture point that must never hang, throw, grow
 * without bound or leak into `Object.prototype`. Not a test file on purpose:
 * Jest picks up `*.test.ts(x)` only, so any entry point (console formatter,
 * redactBounded, later the WebSocket and push log) imports this table and runs
 * it through {@link describeHostileInputs}.
 */
export interface HostileInput {
  name: string;
  build: () => unknown;
}

function nested(depth: number, wrap: (inner: unknown) => unknown): unknown {
  let value: unknown = 'leaf';
  for (let level = 0; level < depth; level++) {
    value = wrap(value);
  }
  return value;
}

function throwing(label: string): never {
  throw new Error(`hostile ${label}`);
}

function cycle(): unknown {
  const root: Record<string, unknown> = { name: 'root' };
  root.self = root;
  root.list = [root, { back: root }];
  return root;
}

function throwingGetter(): unknown {
  const target: Record<string, unknown> = { ok: 1 };
  Object.defineProperty(target, 'boom', {
    enumerable: true,
    get: () => throwing('getter'),
  });
  return target;
}

function throwingStringify(): unknown {
  return {
    toString: () => throwing('toString'),
    valueOf: () => throwing('valueOf'),
    toJSON: () => throwing('toJSON'),
    [Symbol.toPrimitive]: () => throwing('toPrimitive'),
  };
}

function throwingProxy(): unknown {
  const trap = (label: string) => () => throwing(label);
  return new Proxy(
    {},
    {
      get: trap('get'),
      ownKeys: trap('ownKeys'),
      has: trap('has'),
      getPrototypeOf: trap('getPrototypeOf'),
      getOwnPropertyDescriptor: trap('getOwnPropertyDescriptor'),
    },
  );
}

function revokedProxy(): unknown {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
}

function hugeObject(): unknown {
  const out: Record<string, number> = {};
  for (let index = 0; index < 100_000; index++) {
    out[`k${index}`] = index;
  }
  return out;
}

function errorWithHostileMessage(): unknown {
  const error = new Error('x');
  Object.defineProperty(error, 'message', { get: () => throwing('message') });
  Object.defineProperty(error, 'stack', { get: () => throwing('stack') });
  return error;
}

function errorWithHugeStack(): unknown {
  const error = new Error('big');
  Object.defineProperty(error, 'stack', {
    value: `Error: big\n${'    at frame (file.js:1:1)\n'.repeat(200_000)}`,
  });
  return error;
}

const sparse: unknown[] = [];
sparse[1_000_000_000] = 'far';

export const HOSTILE_INPUTS: readonly HostileInput[] = [
  { name: 'cycle', build: cycle },
  {
    name: 'object nested 5000 deep',
    build: () => nested(5000, (v) => ({ v })),
  },
  { name: 'array nested 5000 deep', build: () => nested(5000, (v) => [v]) },
  {
    name: '__proto__ key from JSON.parse',
    build: () =>
      JSON.parse('{"__proto__":{"polluted":true,"isAdmin":true},"a":1}'),
  },
  {
    name: 'nested __proto__ key',
    build: () => JSON.parse('{"a":{"__proto__":{"polluted":true}}}'),
  },
  { name: 'throwing getter', build: throwingGetter },
  {
    name: 'throwing toString / toJSON / toPrimitive',
    build: throwingStringify,
  },
  { name: 'proxy with throwing traps', build: throwingProxy },
  { name: 'revoked proxy', build: revokedProxy },
  { name: '5 MB string', build: () => 'a'.repeat(5 * 1024 * 1024) },
  {
    name: '5 MB string starting with a secret',
    build: () => `Bearer abc.def.ghi ${'b'.repeat(5 * 1024 * 1024)}`,
  },
  {
    name: 'lone surrogates',
    build: () => ['\ud800', '\udc00abc', `x${'\ud83d'.repeat(5000)}`],
  },
  {
    name: 'null-prototype object',
    build: () => Object.assign(Object.create(null) as object, { a: 1 }),
  },
  { name: 'array with a hole a billion slots away', build: () => sparse },
  {
    name: 'array of 100 000 items',
    build: () => Array.from({ length: 100_000 }, (_, index) => index),
  },
  { name: 'object with 100 000 keys', build: hugeObject },
  { name: '10 MB typed array', build: () => new Uint8Array(10_000_000) },
  {
    name: 'Map and Set with many entries',
    build: () => [
      new Map(Array.from({ length: 5000 }, (_, i) => [i, i])),
      new Set(Array.from({ length: 5000 }, (_, i) => i)),
    ],
  },
  { name: 'symbol', build: () => Symbol('s') },
  { name: 'bigint', build: () => 12345678901234567890n },
  { name: 'function', build: () => function named() {} },
  { name: 'invalid Date', build: () => new Date(NaN) },
  { name: 'NaN, Infinity, -0', build: () => [NaN, Infinity, -0] },
  {
    name: 'error with throwing message and stack',
    build: errorWithHostileMessage,
  },
  { name: 'error with a 200 000 frame stack', build: errorWithHugeStack },
];

export interface HostileRunOptions {
  /** Longest acceptable result, in characters (JSON for non-strings). */
  maxOutputChars?: number;
}

function size(output: unknown): number {
  if (typeof output === 'string') {
    return output.length;
  }
  return JSON.stringify(output)?.length ?? 0;
}

/**
 * Registers one test per hostile input: `run` must not throw, must stay
 * within `maxOutputChars` and must leave `Object.prototype` untouched.
 */
export function describeHostileInputs(
  label: string,
  run: (input: unknown) => unknown,
  options: HostileRunOptions = {},
): void {
  const limit = options.maxOutputChars ?? 20_000;
  describe(`${label}: hostile inputs`, () => {
    it.each(HOSTILE_INPUTS.map((input) => [input.name, input] as const))(
      '%s',
      (_name, input) => {
        const value = input.build();
        const started = Date.now();
        let output: unknown;
        expect(() => {
          output = run(value);
        }).not.toThrow();
        expect(size(output)).toBeLessThanOrEqual(limit);
        expect(Date.now() - started).toBeLessThan(2000);
        expect(Object.keys(Object.prototype)).toEqual([]);
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
      },
    );
  });
}
