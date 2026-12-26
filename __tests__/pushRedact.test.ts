import { PushLogger } from '../src/modules/push';
import { cleanData, cleanText, maskTokens } from '../src/modules/push/redact';
import type { PushLogEntry } from '../src/core/types';
import { describeHostileInputs } from './support/hostileInputs';

function record(input: unknown): PushLogEntry | undefined {
  let stored: PushLogEntry | undefined;
  new PushLogger({ onEntry: (entry) => (stored = entry) }).record(input);
  return stored;
}

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJTRU5UX0pXVCJ9.c2lnbmF0dXJl';
const HEX_TOKEN = 'a3f9'.repeat(16);
const FCM_TOKEN = `dQw4w9WgXcQ:APA91bSENT${'Ab3dEf6hIj'.repeat(8)}`;
const MIXED_TOKEN = 'SENTq9Zx7Lm2Vb8Kp4Rt6Yw1Nc3Hd5Jg0Fs';
/** The secret sits under an object, where only key-aware parsing finds it. */
const KEYED = '{"credentials":{"user":"SENT_NESTED"}}';

describe('what never reaches a stored push', () => {
  it.each<[string, unknown, string]>([
    ['Bearer in the body', { body: 'Bearer SENT_BEARER_123456' }, 'SENT_'],
    ['a JWT in the title', { title: `hi ${JWT}` }, 'c2lnbmF0dXJl'],
    ['a JWT under data', { data: { note: JWT } }, 'c2lnbmF0dXJl'],
    [
      'a query token in a deep link',
      { data: { deeplink: 'myapp://reset?token=SENT_QUERY&a=1' } },
      'SENT_QUERY',
    ],
    [
      'a query token behind a long custom scheme',
      { data: { go: 'com.company.app.debug://cb?access_token=SENT_LONG' } },
      'SENT_LONG',
    ],
    [
      'userinfo in a URL',
      { data: { x: 'https://user:SENT_PASS@example.com/a' } },
      'SENT_PASS',
    ],
    [
      'a token in a URL path under a neutral key',
      { data: { x: 'myapp://app/reset/SENT0123456789abcdefgh' } },
      'SENT0123456789',
    ],
    [
      'a token in a path-only link',
      { data: { click_action: '/magic/SENT0123456789abcdefgh' } },
      'SENT0123456789',
    ],
    ['a secret key', { data: { password: 'SENT_PW' } }, 'SENT_PW'],
    [
      'a secret key inside JSON text',
      { data: { payload: '{"credentials":{"user":"SENT_USER"}}' } },
      'SENT_USER',
    ],
    [
      'a number under a secret key inside JSON text',
      { data: { payload: '{"pin":918273}' } },
      '918273',
    ],
    [
      'data that is itself JSON text',
      { data: '{"token":{"value":"SENT_WHOLE"}}' },
      'SENT_WHOLE',
    ],
    [
      'JSON text below the top level',
      { data: { aps: { payload: KEYED } } },
      'SENT_NESTED',
    ],
    ['JSON text in an array', { data: [KEYED] }, 'SENT_NESTED'],
    [
      'JSON text inside data that is JSON text',
      { data: JSON.stringify({ payload: KEYED }) },
      'SENT_NESTED',
    ],
    [
      'twice encoded JSON text',
      { data: { payload: JSON.stringify({ inner: KEYED }) } },
      'SENT_NESTED',
    ],
    [
      'JSON text in an array after a number',
      { data: { a: { b: `[1,${KEYED}]` } } },
      'SENT_NESTED',
    ],
    [
      'JSON text that was cut short',
      { data: { payload: KEYED.slice(0, -2) } },
      'SENT_NESTED',
    ],
    [
      'a token in a link with spaces around it',
      { data: { x: ' myapp://app/reset/SENT0123456789abcdefgh ' } },
      'SENT0123456789',
    ],
    ['a hex device token', { data: { device: HEX_TOKEN } }, HEX_TOKEN],
    ['a registration token', { body: `to ${FCM_TOKEN}` }, 'APA91bSENT'],
    ['a token under a neutral key', { data: { a: MIXED_TOKEN } }, 'SENTq9'],
    ['a token as a key name', { data: { [MIXED_TOKEN]: 1 } }, 'SENTq9'],
    ['a token in the source', { source: MIXED_TOKEN }, 'SENTq9'],
  ])('%s', (_name, input, sentinel) => {
    const entry = record(input);
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry)).not.toContain(sentinel);
  });

  it('a token cut in half by the scrub window', () => {
    // Under 32 characters of the token are left in the window, too short for
    // `maskTokens` to hide without the trim.
    const lead = `Bearer ${'x'.repeat(1920)} `;
    const title = `${lead}${'word '.repeat(10)}${HEX_TOKEN.repeat(4)}`;
    expect(cleanText(title).text).not.toContain('a3f9a3f9');
  });

  it('a token in an id longer than the cap', () => {
    const entry = record({ id: `${'m-'.repeat(90)}:${HEX_TOKEN}` });
    expect(entry?.messageId).toContain(':[redacted]');
    expect(entry?.messageId).not.toContain('a3f9a3f9');
  });
});

describe('links inside text', () => {
  const LINK = 'myapp://app/reset/SENT0123456789abcdefgh';
  const MASKED = 'myapp://app/reset/:id';

  it.each([
    [
      'in a sentence',
      `Reset here: ${LINK} today`,
      `Reset here: ${MASKED} today`,
    ],
    ['before a period', `Open ${LINK}.`, `Open ${MASKED}.`],
    ['in brackets', `(see ${LINK}),`, `(see ${MASKED}),`],
    ['alone, with a period', `${LINK}.`, `${MASKED}.`],
    ['before a full-width stop', `開く ${LINK}。`, `開く ${MASKED}。`],
    ['with text right after it', `${LINK}。次へ`, `${MASKED}。次へ`],
    ['in bold', `**${LINK}**`, `**${MASKED}**`],
    [
      'on the web',
      'go https://app.example.com/magic/SENT9f8e7d6c5b4a3928!',
      'go https://app.example.com/magic/:id!',
    ],
  ])('masks a path token %s', (_name, text, expected) => {
    expect(cleanText(text).text).toBe(expected);
    expect(cleanData({ text }).data).toEqual({ text: expected });
  });

  it('masks it in every field alike', () => {
    const entry = record({
      id: LINK,
      title: LINK,
      body: `Tap ${LINK}`,
      source: LINK,
      data: { url: LINK, list: [`at ${LINK}`] },
    });
    expect(JSON.stringify(entry)).not.toContain('SENT0123456789');
    expect(entry?.body).toBe(`Tap ${MASKED}`);
  });

  it.each([
    'myapp://cb?token=abc',
    'open myapp://cb?token=abc.',
    '(myapp://cb?a=1#access_token=abc)',
    'https://user:pw@example.com/a, then',
  ])('leaves a redacted value as it is: %s', (text) => {
    const once = cleanText(text).text ?? '';
    expect(once).toContain('[redacted]');
    expect(once).not.toContain('[redacted]]');
    expect(cleanText(once).text).toBe(once);
    expect(cleanData({ text }).data).toEqual({ text: once });
  });
});

describe('JSON stringified more than once', () => {
  const twice = (value: unknown) => JSON.stringify(JSON.stringify(value));
  const OBJECT = twice({ credentials: { user: 'SENT_NESTED' } });
  const ARRAY = twice({ token: ['SENT_ARR'] });

  it.each<[string, unknown]>([
    ['under a top-level key', { payload: OBJECT }],
    ['an array, under a top-level key', { payload: ARRAY }],
    ['as data itself', OBJECT],
    ['below the top level', { aps: { payload: OBJECT } }],
    ['an array, below the top level', { aps: { payload: ARRAY } }],
    ['in an array', [OBJECT, ARRAY]],
    ['inside JSON text', JSON.stringify({ a: { payload: OBJECT } })],
    ['three times', { payload: JSON.stringify(OBJECT) }],
    ['three times, deeper', { a: { b: JSON.stringify(ARRAY) } }],
    ['cut short', { a: { b: OBJECT.slice(0, -3) } }],
  ])('keeps no secret %s', (_name, data) => {
    const entry = record({ data });
    expect(entry?.data).toBeDefined();
    expect(JSON.stringify(entry)).not.toContain('SENT_');
  });

  it('keeps the rest of what it can read', () => {
    const data = twice({ orderId: 'A-17', password: 'SENT_PW' });
    const expected = { orderId: 'A-17', password: '[redacted]' };
    expect(cleanData(data).data).toEqual(expected);
    expect(cleanData({ a: { b: data } }).data).toEqual({ a: { b: expected } });
  });

  it('keeps quoted prose', () => {
    const data = {
      a: '"Sale": 50% off',
      b: { c: '"He said \\"no\\": twice"' },
      d: '"He said \\"no\\": twice"',
    };
    expect(cleanData(data)).toMatchObject({ data, cut: false });
  });
});

describe('ordinary deep links', () => {
  it.each([
    'myapp://open?screen=OrderDetailsConfirmationScreen',
    'https://shop.example.com/?utm_campaign=black_friday_sale_2024',
    'https://shop.example.com/img/banner-summer-sale-2024.png',
    'https://shop.example.com/docs#section-2024-annual-report',
    'myapp://go?to=%2Forders%2Fhistory%2F2024%2Fsummary',
  ])('keeps %s', (link) => {
    expect(cleanText(`Open ${link}`).text).toBe(`Open ${link}`);
    expect(cleanData({ link }).data).toEqual({ link });
  });
});

describe('what stays readable', () => {
  it.each([
    '550e8400-e29b-41d4-a716-446655440000',
    'order-status-changed-notification-for-customer',
    'ORDER_STATUS_CHANGED_NOTIFICATION_TYPE',
    'https://shop.example.com/products/summer-sale?campaign=autumn',
    'see /api/v2/Users/42/NotificationSettings/Email',
  ])('%s', (value) => {
    expect(cleanData({ value }).data).toEqual({ value });
  });
});

describe('bounds', () => {
  it('caps title and body at 500 characters', () => {
    const entry = record({ title: 'ab '.repeat(400), body: 'short' });
    expect(entry?.title).toBe(`${'ab '.repeat(400).slice(0, 500)}…[truncated]`);
    expect(entry?.body).toBe('short');
    expect(entry?.truncated).toBe(true);
  });

  it('keeps about 1000 characters of data', () => {
    const data: Record<string, string> = {};
    for (let i = 0; i < 10; i++) {
      data[`k${i}`] = 'word '.repeat(60);
    }
    const entry = record({ data });
    expect(JSON.stringify(entry?.data).length).toBeLessThan(1100);
    expect(entry?.dataKeys).toHaveLength(10);
    expect(entry?.truncated).toBe(true);
  });

  it.each<[string, Record<string, string>]>([
    [
      'a long name',
      {
        message: 'word '.repeat(400).slice(0, 975),
        deep_link_fallback_description: 'lorem '.repeat(300),
      },
    ],
    [
      'a later name',
      { a: 'word '.repeat(199), ['k'.repeat(20)]: 'word '.repeat(400) },
    ],
  ])('stops at the budget when it runs out inside %s', (_name, data) => {
    const clean = cleanData(data);
    expect(JSON.stringify(clean.data).length).toBeLessThan(1100);
    expect(clean.cut).toBe(true);
  });

  it('keeps 30 keys and counts them all', () => {
    const data = Object.fromEntries(
      Array.from({ length: 45 }, (_, i) => [`k${i}`, i]),
    );
    const clean = cleanData(data);
    expect(clean.keys).toHaveLength(30);
    expect(clean.keyCount).toBe(45);
    expect(clean.cut).toBe(true);
  });

  it('only measures JSON text too long to parse', () => {
    const payload = `{"password":"SENT_PW","x":"${'y'.repeat(30_000)}"}`;
    expect(cleanData({ payload })).toMatchObject({
      data: { payload: `[JSON text, ${payload.length} characters]` },
      cut: true,
    });
  });

  it('keeps text that only looks like JSON', () => {
    const data = { a: '[draft] hello', b: { c: '[Sale] 50% off' } };
    expect(cleanData(data)).toMatchObject({ data, cut: false });
  });

  it('drops JSON text it cannot read rather than keep it', () => {
    expect(cleanData({ a: { b: '{"name":"x"' } })).toMatchObject({
      data: { a: { b: '[unreadable JSON text]' } },
      cut: true,
    });
  });

  it('stops opening JSON nested in JSON', () => {
    let text = JSON.stringify({ leaf: 'SENT_DEEP' });
    for (let i = 0; i < 5; i++) {
      text = JSON.stringify({ n: text });
    }
    const clean = cleanData({ a: { b: text } });
    expect(JSON.stringify(clean.data)).not.toContain('SENT_DEEP');
    expect(clean.cut).toBe(true);
  });

  it('does not let a __proto__ key change a prototype', () => {
    const clean = cleanData('{"__proto__":{"polluted":true}}');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(clean.data)).toBe(Object.prototype);
  });
});

describe('pathological strings stay linear', () => {
  it.each([
    'a',
    'a.',
    'a-',
    '/',
    'a/',
    '=',
    '+',
    'eyJ',
    '://',
    'a://',
    '{',
    '[',
    ' ',
    'x ',
    'Bearer ',
    'token=',
    '"',
    '\\"',
  ])('%j', (unit) => {
    const text = unit.repeat(Math.ceil(4096 / unit.length));
    const started = Date.now();
    record({
      id: text,
      title: text,
      body: `${text} `,
      source: text,
      data: { [text]: text, url: `https://${text}` },
    });
    maskTokens(`${text} `);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

const size = (run: (input: unknown) => unknown) => (input: unknown) =>
  run(input) ?? '';

describeHostileInputs('push input', size(record));
describeHostileInputs(
  'push data',
  size((data) => record({ data })),
);
describeHostileInputs(
  'push title, body and ids',
  size((value) =>
    record({ title: value, body: value, id: value, source: value }),
  ),
);
