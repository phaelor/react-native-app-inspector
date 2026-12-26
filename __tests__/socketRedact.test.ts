import type { SocketLogEntry } from '../src/core/types';
import {
  parseSession,
  serializeSession,
} from '../src/modules/persistence/format';
import { SocketLogger } from '../src/modules/websocket';
import {
  MAX_PREVIEW_CHARS,
  describeFrame,
  scrubReason,
  utf8Length,
} from '../src/modules/websocket/frameText';
import { makeSocketClass } from './support/fakeSocket';
import { describeHostileInputs } from './support/hostileInputs';

const OPAQUE = 'AbCdEfGhIjKlMnOpQrStUvWx12';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';

function capture() {
  const Socket = makeSocketClass();
  let entries: SocketLogEntry[] = [];
  const logger = new SocketLogger({
    onEntries: (sockets) => {
      entries = sockets;
    },
    timers: { set: () => 0, clear: () => {} },
  });
  logger.start({
    getWebSocket: () => Socket,
    getDevContext: () => ({ scriptUrl: undefined }),
  });
  return {
    Socket,
    logger,
    entries: () => {
      logger.flush();
      return entries;
    },
  };
}

describe('authentication frames', () => {
  it.each([
    ['{"type":"connection_init","payload":{"k":"SENT_A"}}', 'connection_init'],
    ['{"type":"auth","value":"SENT_A"}', 'auth'],
    ['{"action":"login","p":"SENT_A"}', 'login'],
    ['{"method":"authorize","params":["SENT_A"]}', 'authorize'],
    ['{"event":"authenticate","data":"SENT_A"}', 'authenticate'],
    ['["auth","SENT_A"]', 'auth'],
    ['42["authenticate","SENT_A"]', 'authenticate'],
    ['42/admin,7["auth","SENT_A"]', 'auth'],
    ['AUTH SENT_A', 'AUTH'],
    ['40{"token":"SENT_A"}', 'connect'],
    ['40/admin,{"sid":"SENT_A"}', 'connect'],
    [`{"pad":"${'x'.repeat(50_000)}SENT_A","type":"auth"}`, 'auth'],
  ])('keeps only the name and size of %s', (frame, auth) => {
    expect(describeFrame(frame, false)).toEqual({
      kind: 'text',
      bytes: utf8Length(frame),
      auth,
    });
  });

  it.each([
    ['SENT_A', ''],
    ['{"token_":"SENT_A"}', ''],
    ['{"type":"hello","v":"SENT_A"}', 'hello'],
    ['42["join","SENT_A"]', 'join'],
    // Outside socket.io an array's first item is data, not a name.
    ['["SENT_A","x"]', ''],
  ])('treats a first frame as authentication: %s', (frame, auth) => {
    expect(describeFrame(frame, true)).toEqual({
      kind: 'text',
      bytes: utf8Length(frame),
      auth,
    });
  });

  it.each([
    '{"type":"message","body":"about auth"}',
    '{"author":"ann","authority":1}',
    'authors: 3',
  ])('keeps a preview of %s', (frame) => {
    expect(describeFrame(frame, false)).toHaveProperty('preview', frame);
  });

  it('covers the first text frame in each direction', () => {
    const t = capture();
    const socket = new t.Socket('wss://api.example.com/live');
    socket.open();
    // The server speaks first, so the client's credential is its own first.
    socket.receive('SENT_CHALLENGE');
    socket.receive(new ArrayBuffer(4));
    socket.send(new ArrayBuffer(4));
    socket.send('SENT_CREDENTIAL');
    socket.send('later');
    const frames = t.entries()[0]?.frames ?? [];
    expect(frames.map((frame) => frame.preview)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      'later',
    ]);
    expect(JSON.stringify(t.entries())).not.toContain('SENT_');
  });
});

describe('frame previews', () => {
  const preview = (frame: string): string =>
    describeFrame(frame, false)?.preview ?? '';

  it.each([
    `{"token":"SENT_${OPAQUE}"}`,
    `{"user":{"password":"SENT_pw"}}`,
    `42["join",{"access_token":"SENT_at"}]`,
    `42["join","${OPAQUE}"]`,
    `["subscribe",["${OPAQUE}"]]`,
    `{"params":["${OPAQUE}"]}`,
    `SUB ${OPAQUE} 1`,
    `hello Bearer SENT_bearer_value_123`,
    `jwt ${JWT} end`,
    `{"note":"${JWT}"}`,
    `open wss://user:SENT_pw@h.example.com/x?token=SENT_q`,
    'token=SENT_form&x=1',
  ])('hides the secret in %s', (frame) => {
    const text = preview(frame);
    expect(text).not.toBe('');
    expect(text).not.toContain('SENT_');
    expect(text).not.toContain(OPAQUE);
    expect(text).not.toContain(JWT);
  });

  it('keeps ordinary text and the packet prefix', () => {
    expect(preview('42["chat","hello there"]')).toBe(
      '42["chat","hello there"]',
    );
    expect(preview('plain words only')).toBe('plain words only');
  });

  it('caps the preview and keeps the exact size', () => {
    const frame = 'word '.repeat(100_000);
    const content = describeFrame(frame, false);
    expect(content?.bytes).toBe(frame.length);
    expect(content?.preview?.length).toBeLessThanOrEqual(
      MAX_PREVIEW_CHARS + 20,
    );
  });

  it.each([
    ['the preview cap', MAX_PREVIEW_CHARS],
    ['the scrub window', 8 * 1024],
  ])('recognises a secret lying across %s', (_name, cut) => {
    for (const secret of [JWT, OPAQUE]) {
      for (const before of [1, 10, secret.length - 1]) {
        const lead = 'a '.repeat(cut).slice(0, cut - before - 1);
        const text = preview(`${lead} ${secret} tail`);
        expect(text).not.toContain(secret.slice(0, before + 4));
      }
    }
  });

  it('drops a token cut by the window when redaction shortened the text', () => {
    const lead = `token=${'s'.repeat(7000)} ${'a '.repeat(590)}`;
    const text = preview(`${lead}${OPAQUE} tail`.padEnd(9000, ' x'));
    expect(text).not.toContain(OPAQUE.slice(0, 8));
  });
});

describe('utf8Length', () => {
  it.each(['', 'abc', 'é', '€', '😀', 'a\ud800', '\udc00b', 'mix é € 😀'])(
    'matches the encoder for %j',
    (text) => {
      expect(utf8Length(text)).toBe(Buffer.byteLength(text, 'utf8'));
    },
  );
});

describe('close reasons and URLs', () => {
  it('scrubs a reason that quotes the address or a token', () => {
    const reason = scrubReason(
      `failed for wss://u:SENT_pw@h.example.com/live/${OPAQUE}?token=SENT_q (${JWT}) ${OPAQUE}`,
    );
    expect(reason).toContain('failed for wss://');
    expect(reason).not.toContain('SENT_');
    expect(reason).not.toContain(OPAQUE);
    expect(reason).not.toContain(JWT);
    expect(scrubReason('x'.repeat(10_000)).length).toBeLessThanOrEqual(520);
  });

  it('never keeps a secret from the socket, and saves no frames', () => {
    const t = capture();
    const socket = new t.Socket(
      `wss://SENT_user:SENT_pw@h.example.com/s/${OPAQUE}/${JWT}?token=SENT_q#SENT_f`,
    );
    socket.open();
    socket.send('{"type":"hello"}');
    socket.send('FRAMEPREVIEW words');
    socket.finish(4001, `bad token=SENT_reason for ${OPAQUE}`);

    const [entry] = t.entries();
    expect(entry?.url).toBe(
      'wss://[redacted]@h.example.com/s/:id/:id?token=[redacted]',
    );
    expect(entry?.frames.at(-1)?.preview).toBe('FRAMEPREVIEW words');
    const live = JSON.stringify(t.entries());
    const saved = serializeSession(
      { session: 's', startedAt: 1, events: [], sockets: t.entries() },
      { savedAt: 2, reason: 'manual' },
    );
    for (const secret of ['SENT_', OPAQUE, JWT]) {
      expect(live).not.toContain(secret);
      expect(saved).not.toContain(secret);
    }
    expect(saved).not.toContain('FRAMEPREVIEW');
  });
});

describe('saved socket rows', () => {
  const entry: SocketLogEntry = {
    id: 'ws-1',
    seq: 1,
    url: 'wss://h.example.com/live?room=1',
    state: 'closed',
    firstSeenAt: 10,
    openedAt: 11,
    closedAt: 12,
    closeCode: 1000,
    closeReason: 'done',
    sentCount: 2,
    receivedCount: 3,
    sentBytes: 20,
    receivedBytes: 30,
    dropped: 0,
    frames: [
      {
        seq: 1,
        timestamp: 11,
        direction: 'in',
        kind: 'text',
        bytes: 4,
        preview: 'FRAMEPREVIEW',
      },
    ],
  };
  const save = (sockets: unknown[]) =>
    serializeSession(
      {
        session: 's',
        startedAt: 1,
        events: [],
        sockets: sockets as SocketLogEntry[],
      },
      { savedAt: 2, reason: 'manual' },
    );

  it('keeps metadata, not the query or the frames', () => {
    const saved = save([entry]);
    expect(saved).not.toContain('FRAMEPREVIEW');
    expect(parseSession(saved)?.sockets).toEqual([
      {
        ...entry,
        url: 'wss://h.example.com/live',
        dropped: 5,
        frames: [],
      },
    ]);
    expect(parseSession(save(parseSession(saved)?.sockets ?? []))).toEqual(
      parseSession(saved),
    );
  });

  it('keeps a row with a long URL and reason', () => {
    const long = {
      ...entry,
      url: `wss://h.example.com/${'"'.repeat(600)}`,
      closeReason: '"'.repeat(600),
    };
    expect(parseSession(save([long]))?.sockets).toHaveLength(1);
    const controls = {
      ...long,
      url: `wss://h.example.com/${'\u0001'.repeat(600)}`,
    };
    expect(parseSession(save([controls]))?.sockets).toHaveLength(1);
  });

  it('keeps the newest 20 connections', () => {
    const many = Array.from({ length: 30 }, (_, seq) => ({ ...entry, seq }));
    const sockets = parseSession(save(many))?.sockets ?? [];
    expect(sockets.map((socket) => socket.seq)).toEqual(
      many.slice(10).map((socket) => socket.seq),
    );
  });

  it('drops a malformed row and keeps the others', () => {
    const rows = [
      null,
      { ...entry, state: 'weird' },
      { ...entry, sentCount: 'many' },
      { ...entry, url: 5 },
      entry,
    ];
    expect(parseSession(save(rows))?.sockets).toHaveLength(1);
    const raw = JSON.parse(save([])) as Record<string, unknown>;
    expect(
      parseSession(JSON.stringify({ ...raw, sockets: rows }))?.sockets,
    ).toHaveLength(1);
  });

  it('scrubs a row written without scrubbing', () => {
    const raw = JSON.parse(save([])) as Record<string, unknown>;
    const stored = JSON.stringify({
      ...raw,
      sockets: [
        {
          ...entry,
          url: `wss://u:SENT_pw@h.example.com/${OPAQUE}?token=SENT_q`,
          closeReason: `token=SENT_r ${OPAQUE}`,
        },
      ],
    });
    const parsed = JSON.stringify(parseSession(stored));
    expect(parsed).not.toContain('SENT_');
    expect(parsed).not.toContain(OPAQUE);
  });

  it('loads a session saved without sockets', () => {
    const current = JSON.parse(save([])) as Record<string, unknown>;
    delete current.sockets;
    expect(parseSession(JSON.stringify(current))?.sockets).toBeUndefined();
    const old = JSON.stringify({
      savedAt: 1,
      session: 's',
      startedAt: 1,
      events: [],
    });
    expect(parseSession(old)).toMatchObject({ version: 1 });
    expect(parseSession(old)?.sockets).toBeUndefined();
  });
});

const run = capture();
const hostile = new run.Socket('wss://api.example.com/hostile');
hostile.open();
hostile.send('{"type":"hello"}');
hostile.receive('{"type":"hello"}');

/** What the newest entry holds, without the frames of earlier inputs. */
function lastRecorded(): unknown {
  const entry = run.entries()[0];
  return { ...entry, frames: entry?.frames.slice(-1) };
}

describeHostileInputs(
  'socket message',
  (input) => {
    hostile.send(input);
    hostile.receive(input);
    return lastRecorded();
  },
  { maxOutputChars: 8_000 },
);

describeHostileInputs(
  'socket close reason',
  (input) => {
    hostile.dispatchEvent({ type: 'close', code: input, reason: input });
    return lastRecorded();
  },
  { maxOutputChars: 8_000 },
);

describeHostileInputs(
  'socket event',
  (input) => {
    hostile.dispatchEvent(input);
    expect(hostile.dispatched.at(-1)).toBe(input);
    return lastRecorded();
  },
  { maxOutputChars: 8_000 },
);
