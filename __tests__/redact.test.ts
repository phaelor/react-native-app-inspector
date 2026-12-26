import {
  isSecretKey,
  redactHeaders,
  redactText,
  redactUrl,
  redactValue,
  sanitizeBody,
  scrubPersistedUrl,
  REDACTED,
  TRUNCATED_SUFFIX,
} from '../src/modules/network/redact';

describe('isSecretKey', () => {
  it.each([
    'password',
    'Password',
    'user_password',
    'userPassword',
    'access_token',
    'authToken',
    'x-api-key',
    'X-API-Key',
    'Authorization',
    'Proxy-Authorization',
    'Cookie',
    'Set-Cookie',
    'client_secret',
    'refreshToken',
    'session_id',
    'otp',
    'cvv',
    'pin',
    'cardNumber',
  ])('redacts %s', (key) => {
    expect(isSecretKey(key)).toBe(true);
  });

  it.each([
    'author',
    'authorId',
    'shipping',
    'shippingAddress',
    'refreshedAt',
    'sessionCount',
    'tokenExpiry',
    'passwordRules',
    'pinned',
    'spinner',
    'keyword',
    'Access-Control-Allow-Credentials',
    'name',
    'email',
    'expiresIn',
  ])('keeps %s', (key) => {
    expect(isSecretKey(key)).toBe(false);
  });
});

describe('redactValue', () => {
  it('redacts nested secrets and keeps the rest', () => {
    expect(
      redactValue({
        user: { name: 'bob', password: 'x', profile: { authorId: 7 } },
        tokens: [{ accessToken: 'a' }, { refreshToken: 'b' }],
      }),
    ).toEqual({
      user: { name: 'bob', password: REDACTED, profile: { authorId: 7 } },
      tokens: [{ accessToken: REDACTED }, { refreshToken: REDACTED }],
    });
  });
});

describe('redactUrl', () => {
  it('redacts secret query params only', () => {
    expect(
      redactUrl(
        'https://a.com/p?key=1&keyword=2&sig=3&access_token=4&page=5#f',
      ),
    ).toBe(
      `https://a.com/p?key=${REDACTED}&keyword=2&sig=${REDACTED}&access_token=${REDACTED}&page=5#f`,
    );
  });

  it('survives malformed percent escapes', () => {
    expect(redactUrl('https://a.com/p?q=%E0%A4%A&token=t')).toBe(
      `https://a.com/p?q=%E0%A4%A&token=${REDACTED}`,
    );
  });
});

describe('redactUrl userinfo and fragment', () => {
  it('strips userinfo from the authority', () => {
    expect(redactUrl('https://bob:hunter2@api.example.com/v1/a?page=2')).toBe(
      `https://${REDACTED}@api.example.com/v1/a?page=2`,
    );
    expect(redactUrl('https://tok3n@api.example.com')).toBe(
      `https://${REDACTED}@api.example.com`,
    );
  });

  it('does not mistake an @ in the path or query for userinfo', () => {
    expect(redactUrl('https://a.com/p?email=a@b.com')).toBe(
      'https://a.com/p?email=a@b.com',
    );
    expect(redactUrl('https://a.com/@scope/pkg')).toBe(
      'https://a.com/@scope/pkg',
    );
    expect(redactUrl('/users/@me')).toBe('/users/@me');
  });

  it('treats the fragment like a query, with or without a ?', () => {
    expect(redactUrl('https://a.com/cb#access_token=SECRET&state=ok')).toBe(
      `https://a.com/cb#access_token=${REDACTED}&state=ok`,
    );
    expect(redactUrl('https://a.com/p?page=2#id_token=SECRET')).toBe(
      `https://a.com/p?page=2#id_token=${REDACTED}`,
    );
    expect(redactUrl('https://a.com/#/cb?token=SECRET&x=1')).toBe(
      `https://a.com/#/cb?token=${REDACTED}&x=1`,
    );
  });

  it('keeps a plain fragment and a URL without a query as they are', () => {
    expect(redactUrl('https://a.com/docs#section-2')).toBe(
      'https://a.com/docs#section-2',
    );
    expect(redactUrl('https://a.com/docs')).toBe('https://a.com/docs');
  });
});

describe('scrubPersistedUrl', () => {
  it.each([
    ['a UUID', '550e8400-e29b-41d4-a716-446655440000'],
    ['hex', '9f86d081884c7d659a2feaa0c55ad015'],
    ['base64', 'dGhpcy1pcy1hLXNlY3JldC10b2tlbg'],
    ['a long id with digits', 'reset-9876543210-abcdefg'],
  ])('replaces %s in the path with :id', (_name, token) => {
    expect(scrubPersistedUrl(`https://a.com/reset/${token}/confirm`)).toBe(
      'https://a.com/reset/:id/confirm',
    );
  });

  it('keeps short ids, slugs and the host', () => {
    expect(scrubPersistedUrl('https://a.com/v2/orders/1234/items')).toBe(
      'https://a.com/v2/orders/1234/items',
    );
    expect(
      scrubPersistedUrl('https://a.com/blog/how-to-write-a-long-slug-title'),
    ).toBe('https://a.com/blog/how-to-write-a-long-slug-title');
    expect(scrubPersistedUrl('/v1/users/42')).toBe('/v1/users/42');
  });

  it('also redacts userinfo, query and fragment, and leaves them otherwise', () => {
    expect(
      scrubPersistedUrl(
        'https://u:p@a.com/r/550e8400-e29b-41d4-a716-446655440000?token=x&page=2#access_token=y',
      ),
    ).toBe(
      `https://${REDACTED}@a.com/r/:id?token=${REDACTED}&page=2#access_token=${REDACTED}`,
    );
  });
});

describe('scrubPersistedUrl opaque segments', () => {
  const JWT_PATH =
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r';

  it('replaces a JWT used as a path segment', () => {
    expect(scrubPersistedUrl(`https://a.com/verify/${JWT_PATH}/done`)).toBe(
      'https://a.com/verify/:id/done',
    );
    expect(
      scrubPersistedUrl('https://a.com/v/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIx'),
    ).toBe('https://a.com/v/:id');
  });

  it('replaces a percent-encoded base64 segment', () => {
    expect(
      scrubPersistedUrl('https://a.com/reset/AbCdEfGhIjKlMnOpQrStUv%3D%3D/x'),
    ).toBe('https://a.com/reset/:id/x');
  });

  it.each([
    'v1.2.3',
    'app.bundle.js',
    'index.android.bundle',
    'users.json',
    'orders',
    '12345',
    'my.file.name.pdf',
    'status%20page',
    'caf%C3%A9',
  ])('leaves %s alone', (segment) => {
    expect(scrubPersistedUrl(`https://a.com/${segment}/x`)).toBe(
      `https://a.com/${segment}/x`,
    );
  });
});

describe('redactUrl nested URLs', () => {
  it('redacts a URL carried in a query value, encoded or not', () => {
    expect(
      redactUrl(
        'https://a.com/login?next=https%3A%2F%2Fb.com%2Fcb%3Ftoken%3DSENT_X',
      ),
    ).toBe(
      `https://a.com/login?next=${encodeURIComponent(`https://b.com/cb?token=${REDACTED}`)}`,
    );
    expect(
      redactUrl('https://a.com/login?next=https://b.com/cb?token=SENT_X'),
    ).toBe(`https://a.com/login?next=https://b.com/cb?token=${REDACTED}`);
    expect(redactUrl('https://a.com/l#/cb?return=https://u:p@b.com/x')).toBe(
      `https://a.com/l#/cb?return=https://${REDACTED}@b.com/x`,
    );
  });

  it('looks into three levels and then stops', () => {
    const inner = 'https://c.com/x?token=SENT_DEEP';
    const level = (url: string) =>
      `https://h.com/r?u=${encodeURIComponent(url)}`;
    const three = level(level(level(inner)));
    expect(redactUrl(three)).not.toContain('SENT_DEEP');
    const four = level(three);
    expect(redactUrl(four)).toContain('SENT_DEEP');
  });

  it('leaves a harmless nested URL byte for byte', () => {
    const url = 'https://a.com/l?next=https%3A%2F%2Fb.com%2Fhome%3Fpage%3D2';
    expect(redactUrl(url)).toBe(url);
  });

  it.each(['oobCode', 'jwt', 'bearer', 'auth_code', 'sas'])(
    'redacts the %s query parameter',
    (name) => {
      expect(redactUrl(`https://a.com/x?${name}=SENT_X&page=2`)).toBe(
        `https://a.com/x?${name}=${REDACTED}&page=2`,
      );
    },
  );
});

describe('redactText', () => {
  it('replaces Bearer and Basic credentials', () => {
    expect(redactText('Authorization: Bearer abc.DEF-123_xyz== failed')).toBe(
      `Authorization: Bearer ${REDACTED} failed`,
    );
    expect(redactText('sent Basic dXNlcjpwYXNzd29yZA== to server')).toBe(
      `sent Basic ${REDACTED} to server`,
    );
    expect(redactText('Basic usage of the bearer of bad news')).toBe(
      'Basic usage of the bearer of bad news',
    );
  });

  it('replaces JWT-shaped strings and leaves version numbers alone', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r';
    expect(redactText(`session ${jwt} expired`)).toBe(
      `session ${REDACTED} expired`,
    );
    expect(redactText('app 1.2.3 build 4.5.6')).toBe('app 1.2.3 build 4.5.6');
  });

  it('replaces secret key=value pairs and JSON pairs, not other keys', () => {
    expect(redactText('login failed password=hunter2 user=bob')).toBe(
      `login failed password=${REDACTED} user=bob`,
    );
    expect(redactText('body {"access_token":"SECRET","name":"bob"}')).toBe(
      `body {"access_token":"${REDACTED}","name":"bob"}`,
    );
  });

  it('replaces quoted keys, colon separators and non-string values', () => {
    expect(redactText("{'password': 'SENT_A', 'name': 'bob'}")).toBe(
      `{'password': '${REDACTED}', 'name': 'bob'}`,
    );
    expect(redactText('{"pin": 1234, "ok": 1}')).toBe(
      `{"pin": ${REDACTED}, "ok": 1}`,
    );
    expect(redactText('retry with token: SENT_B please')).toBe(
      `retry with token: ${REDACTED} please`,
    );
    expect(redactText('password = SENT_C')).toBe(`password = ${REDACTED}`);
    expect(redactText('cfg {token: "SENT_D"}')).not.toContain('SENT_D');
  });

  it('does not let a non-secret key hide the secret behind it', () => {
    expect(redactText('auth failed: password=SENT_E')).toBe(
      `auth failed: password=${REDACTED}`,
    );
  });

  it('replaces lower-case and upper-case bearer, and other schemes', () => {
    expect(redactText('authorization: bearer SENT_FGHIJKLM')).not.toContain(
      'SENT_F',
    );
    expect(redactText('got BEARER SENT_GHIJKLMN')).toBe(
      `got BEARER ${REDACTED}`,
    );
    expect(redactText('Authorization: Token SENT_HIJKLM')).toBe(
      `Authorization: Token ${REDACTED}`,
    );
    expect(redactText('Proxy-Authorization: Digest SENT_IJKLMN')).toBe(
      `Proxy-Authorization: Digest ${REDACTED}`,
    );
    expect(redactText('Authorization: Bearer abc')).toBe(
      `Authorization: Bearer ${REDACTED}`,
    );
  });

  it('keeps redacting when a secret is followed by prose and stays idempotent', () => {
    const once = redactText(
      'Authorization: Token SENT_J12345 {"token": 5} token: SENT_K password=x',
    );
    expect(once).not.toMatch(/SENT_/);
    expect(redactText(once)).toBe(once);
  });

  it('does not redact a JWT glued to a hyphenated word in quadratic time', () => {
    const started = Date.now();
    redactText('eyJaaaaa-'.repeat(20_000));
    redactText('-eyJ'.repeat(50_000));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(redactText('x eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIx.sig12 y')).toBe(
      `x ${REDACTED} y`,
    );
  });

  it('redacts URLs inside text', () => {
    expect(
      redactText(
        'GET https://u:p@a.com/x?api_key=SECRET&q=1#access_token=T failed',
      ),
    ).toBe(
      `GET https://${REDACTED}@a.com/x?api_key=${REDACTED}&q=1#access_token=${REDACTED} failed`,
    );
  });

  it('is idempotent', () => {
    const once = redactText(
      'Bearer abc123xyz token=zzz https://a.com/?token=x eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig12',
    );
    expect(redactText(once)).toBe(once);
  });

  it('stays fast on hostile input', () => {
    const inputs = [
      'a.'.repeat(100_000),
      'eyJ'.repeat(70_000),
      'Bearer '.repeat(30_000),
      `${' '.repeat(100_000)}Bearer`,
      'a='.repeat(100_000),
    ];
    const started = Date.now();
    for (const input of inputs) {
      redactText(input);
    }
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe('redactText socket URLs', () => {
  it('masks a ticket in a socket URL and leaves a web URL alone', () => {
    expect(
      redactText('failed wss://h.example.com/ws?ticket=abc123XYZsecret'),
    ).toBe('failed wss://h.example.com/ws?ticket=[redacted]');
    const web = 'see https://h.example.com/a?ticket=black_friday_2024';
    expect(redactText(web)).toBe(web);
  });
});

describe('sanitizeBody', () => {
  it('redacts form-encoded bodies per field', () => {
    expect(sanitizeBody('user=bob&password=x&shipping=fast')).toBe(
      `user=bob&password=${REDACTED}&shipping=fast`,
    );
  });
});

describe('redactHeaders', () => {
  it('redacts secret query parameters in URL-valued headers', () => {
    expect(
      redactHeaders({
        location: 'https://api.example.com/posts?api_key=SECRET&q=1/101',
        'Content-Location': '/v1/items?token=abc&page=2',
        Referer: 'https://app.example.com/cb?code=1&access_token=zzz#frag',
        Link: '<https://api.example.com/next?page=2>; rel="next"',
      }),
    ).toEqual({
      location: 'https://api.example.com/posts?api_key=[redacted]&q=1/101',
      'Content-Location': '/v1/items?token=[redacted]&page=2',
      Referer: 'https://app.example.com/cb?code=1&access_token=[redacted]#frag',
      Link: '<https://api.example.com/next?page=2>; rel="next"',
    });
  });

  it('redacts auth-bearing headers and keeps the rest', () => {
    expect(
      redactHeaders({
        Authorization: 'Bearer x',
        Cookie: 'a=1',
        'Set-Cookie': 'b=2',
        'Proxy-Authorization': 'Basic y',
        'x-api-key': 'k',
        'Content-Type': 'application/json',
        'X-Request-Id': 'r',
      }),
    ).toEqual({
      Authorization: REDACTED,
      Cookie: REDACTED,
      'Set-Cookie': REDACTED,
      'Proxy-Authorization': REDACTED,
      'x-api-key': REDACTED,
      'Content-Type': 'application/json',
      'X-Request-Id': 'r',
    });
  });

  it('returns undefined for missing or empty headers', () => {
    expect(redactHeaders(undefined)).toBeUndefined();
    expect(redactHeaders({})).toBeUndefined();
  });
});

describe('redact edge cases', () => {
  it('marks circular references instead of recursing forever', () => {
    const value: Record<string, unknown> = { name: 'a' };
    value.self = value;
    expect(redactValue(value)).toEqual({ name: 'a', self: '[circular]' });
  });

  it('stringifies class instances instead of walking them', () => {
    const when = new Date(0);
    expect(redactValue({ when })).toEqual({ when: String(when) });
  });

  it('replaces binary bodies with a type marker', () => {
    expect(sanitizeBody(new ArrayBuffer(8))).toBe('[ArrayBuffer]');
    expect(sanitizeBody(new Uint8Array(4))).toBe('[Uint8Array]');
  });

  it('falls back to a truncated string when a body cannot be serialized', () => {
    const body = { big: BigInt(1) };
    expect(typeof sanitizeBody(body, 64)).toBe('string');
  });

  it('caps oversized structured bodies', () => {
    const out = sanitizeBody({ data: 'x'.repeat(500) }, 100);
    expect(typeof out).toBe('string');
    expect(String(out).endsWith(TRUNCATED_SUFFIX)).toBe(true);
  });
});
