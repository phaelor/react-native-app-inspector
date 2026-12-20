import { ErrorTracker, type ErrorEntry } from '../src/modules/errors';
import { REDACTED } from '../src/modules/network/redact';

describe('ErrorTracker', () => {
  it('captures console.error / console.warn and restores on stop', () => {
    const entries: ErrorEntry[] = [];
    const tracker = new ErrorTracker({ onEntry: (e) => entries.push(e) });

    const pristineWarn = console.warn;
    tracker.start();
    expect(console.warn).not.toBe(pristineWarn);

    console.error('boom', { code: 500 });
    console.warn('careful');

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      severity: 'error',
      source: 'console.error',
    });
    expect(entries[0]?.message).toContain('boom');
    expect(entries[1]).toMatchObject({
      severity: 'warn',
      source: 'console.warn',
    });

    tracker.stop();
    expect(console.warn).toBe(pristineWarn);

    console.warn('after stop');
    expect(entries).toHaveLength(2);
  });

  it('captures uncaught errors via ErrorUtils', () => {
    const entries: ErrorEntry[] = [];
    const g = globalThis as { ErrorUtils?: unknown };
    const original = g.ErrorUtils;
    type Handler = (e: unknown, fatal?: boolean) => void;
    const holder: { current: Handler } = { current: () => {} };
    g.ErrorUtils = {
      getGlobalHandler: () => holder.current,
      setGlobalHandler: (h: Handler) => {
        holder.current = h;
      },
    };

    const tracker = new ErrorTracker({ onEntry: (e) => entries.push(e) });
    tracker.start();
    holder.current(new Error('kaboom'), true);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ source: 'uncaught', fatal: true });
    expect(entries[0]?.message).toBe('kaboom');

    tracker.stop();
    g.ErrorUtils = original;
  });

  describe('scrubbing', () => {
    const SECRET = 'S3CR3T-sentinel';
    let entries: ErrorEntry[];
    let tracker: ErrorTracker;
    const g = globalThis as { ErrorUtils?: unknown };
    const originalUtils = g.ErrorUtils;
    const originalError = console.error;
    const originalWarn = console.warn;

    beforeEach(() => {
      entries = [];
      // Silence the original console and stand in for the app's own handler.
      console.error = () => {};
      console.warn = () => {};
      tracker = new ErrorTracker({ onEntry: (e) => entries.push(e) });
      tracker.start();
    });

    afterEach(() => {
      tracker.stop();
      console.error = originalError;
      console.warn = originalWarn;
      g.ErrorUtils = originalUtils;
    });

    it('redacts secret keys inside object arguments', () => {
      console.error('request failed', {
        password: SECRET,
        nested: { accessToken: SECRET, ok: 1 },
      });
      const message = entries[0]?.message ?? '';
      expect(message).not.toContain(SECRET);
      expect(message).toContain(REDACTED);
      expect(message).toContain('"ok":1');
    });

    it('scrubs Bearer text, URL secrets and Error messages', () => {
      console.error(`Bearer ${SECRET} rejected`);
      console.warn(
        `GET https://user:${SECRET}@a.com/p?token=${SECRET}#access_token=${SECRET}`,
      );
      console.error(new Error(`auth failed: password=${SECRET}`));
      console.error({ cause: new Error(`Bearer ${SECRET}`) });
      expect(entries).toHaveLength(4);
      for (const entry of entries) {
        expect(entry.message).not.toContain(SECRET);
      }
    });

    it('scrubs the message of an uncaught error', () => {
      type Handler = (e: unknown, fatal?: boolean) => void;
      tracker.stop();
      const holder: { current: Handler } = { current: () => {} };
      g.ErrorUtils = {
        getGlobalHandler: () => holder.current,
        setGlobalHandler: (h: Handler) => {
          holder.current = h;
        },
      };
      tracker = new ErrorTracker({ onEntry: (e) => entries.push(e) });
      tracker.start();
      holder.current(new Error(`Bearer ${SECRET}`), true);
      holder.current(`token=${SECRET}`, false);
      expect(entries).toHaveLength(2);
      expect(entries[0]?.message).toBe(`Bearer ${REDACTED}`);
      expect(entries[1]?.message).toBe(`token=${REDACTED}`);
    });

    it('caps a huge message', () => {
      console.error(`x${'y'.repeat(200_000)}`);
      const message = entries[0]?.message ?? '';
      expect(message.length).toBeLessThan(2100);
      expect(message.endsWith('…[truncated]')).toBe(true);
    });
  });
});
