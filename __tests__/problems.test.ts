import { Timeline } from '../src/modules/timeline';
import {
  PROBLEM_COOLDOWN_MS,
  PROBLEM_DELAY_MS,
  PROBLEM_NEAR_MS,
  PROBLEM_QUIET_MS,
  ProblemReporter,
  describeProblemCauses,
  toProblemDraft,
} from '../src/modules/problems';
import { isQuiet, markQuiet, resetQuiet } from '../src/core/quiet';
import type { InspectorProblem, TimelineEvent } from '../src/core/types';

function harness(start = 1_000_000) {
  let clock = start;
  let n = 0;
  const timeline = new Timeline({
    now: () => clock,
    idFactory: () => `i${n++}`,
  });
  const timers: Array<{ at: number; run: () => void; live: boolean }> = [];
  const delivered: InspectorProblem[] = [];
  const handlerErrors: string[] = [];
  let describe: (event: TimelineEvent) => string | undefined = () => undefined;
  const reporter = new ProblemReporter({
    now: () => clock,
    schedule: (run, ms) => {
      const timer = { at: clock + ms, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    describeCause: (event) => describe(event),
    onHandlerError: (kind) => handlerErrors.push(kind),
  });
  const handler = (problem: InspectorProblem): void => {
    delivered.push(problem);
  };
  reporter.setHandler(handler);

  const advance = (ms: number): void => {
    const end = clock + ms;
    for (;;) {
      const due = timers
        .filter((t) => t.live && t.at <= end)
        .sort((a, b) => a.at - b.at)[0];
      if (!due) {
        break;
      }
      due.live = false;
      clock = Math.max(clock, due.at);
      due.run();
    }
    clock = end;
  };
  const observe = <T extends TimelineEvent | null>(event: T): T => {
    if (event) {
      reporter.observe(event);
    }
    return event;
  };
  return {
    timeline,
    reporter,
    delivered,
    handlerErrors,
    handler,
    advance,
    observe,
    at: (t: number) => {
      clock = t;
    },
    now: () => clock,
    pending: () => timers.filter((t) => t.live).length,
    setDescribe: (fn: typeof describe) => {
      describe = fn;
    },
  };
}

describe('toProblemDraft', () => {
  const t = () => new Timeline({ now: () => 5, idFactory: () => 'x' });

  it('maps an FPS drop with both severities', () => {
    const timeline = t();
    const warn = toProblemDraft(timeline.trackFpsDrop(58, 44));
    expect(warn).toMatchObject({
      kind: 'fps-drop',
      severity: 'warn',
      fields: { kind: 'fps-drop', fromFps: 58, toFps: 44 },
    });
    expect(toProblemDraft(timeline.trackFpsDrop(58, 30))?.severity).toBe(
      'error',
    );
  });

  it('maps a frozen frame', () => {
    const draft = toProblemDraft(t().trackFreeze(912));
    expect(draft).toMatchObject({
      kind: 'frozen-frame',
      severity: 'error',
      fields: { kind: 'frozen-frame', durationMs: 912 },
    });
  });

  it('maps a memory jump up, not down', () => {
    const timeline = t();
    expect(toProblemDraft(timeline.trackMemory(100, 160))).toMatchObject({
      kind: 'memory-jump',
      severity: 'warn',
      fields: { kind: 'memory-jump', beforeMb: 100, afterMb: 160 },
    });
    expect(toProblemDraft(timeline.trackMemory(160, 100))).toBeNull();
    expect(toProblemDraft(timeline.trackMemory(100, 110))).toBeNull();
  });

  it('maps slow renders with both severities', () => {
    const timeline = t();
    const warn = timeline.trackRender('List', 60, 'update');
    const error = timeline.trackRender('List', 200, 'update');
    expect(warn && toProblemDraft(warn)).toMatchObject({
      kind: 'slow-render',
      severity: 'warn',
      fields: { profilerId: 'List', durationMs: 60 },
    });
    expect(error && toProblemDraft(error)?.severity).toBe('error');
  });

  it('maps slow interactions, not fast ones, and drops the tap label', () => {
    const timeline = t();
    const warn = toProblemDraft(
      timeline.trackInteraction('tap "Alice 1200 USD"', 120, 'Home'),
    );
    expect(warn).toMatchObject({
      kind: 'slow-interaction',
      severity: 'warn',
      screen: 'Home',
      fields: { latencyMs: 120 },
    });
    expect(JSON.stringify(warn?.fields)).not.toContain('Alice');
    expect(warn?.message).not.toContain('Alice');
    expect(toProblemDraft(timeline.trackInteraction('quick', 99))).toBeNull();
    expect(
      toProblemDraft(timeline.trackInteraction('slow', 300))?.severity,
    ).toBe('error');
  });

  it('ignores every other event type, even at error severity', () => {
    const timeline = t();
    const events = [
      timeline.trackNetwork({ method: 'GET', url: '/a', durationMs: 9000 }),
      timeline.trackError('boom', 'error'),
      timeline.trackNavigation('Home', 900),
      timeline.trackAction('tap'),
      timeline.trackLifecycle('ready'),
      timeline.add({ type: 'fps', label: 'x', severity: 'info' }),
    ];
    for (const event of events) {
      expect(toProblemDraft(event)).toBeNull();
    }
  });

  it('ignores malformed data written through the timeline', () => {
    const timeline = t();
    const bad = [
      timeline.add({ type: 'fps', label: 'a', severity: 'warn' }),
      timeline.add({
        type: 'fps',
        label: 'b',
        severity: 'warn',
        data: { from: '58', to: 44 },
      }),
      timeline.add({
        type: 'fps',
        label: 'c',
        severity: 'error',
        data: { frozen: true, stallMs: 'long' },
      }),
      timeline.add({
        type: 'memory',
        label: 'd',
        severity: 'warn',
        data: { beforeMb: 1 },
      }),
      timeline.add({ type: 'render', label: 'e', severity: 'warn' }),
      timeline.add({ type: 'interaction', label: 'f', severity: 'warn' }),
      timeline.add({
        type: 'fps',
        label: 'g',
        severity: 'warn',
        data: { from: NaN, to: 3 },
      }),
    ];
    for (const event of bad) {
      expect(toProblemDraft(event)).toBeNull();
    }
  });
});

describe('describeProblemCauses', () => {
  it('names render, navigation and memory causes and never a request', () => {
    const timeline = new Timeline({ now: () => 5, idFactory: () => 'x' });
    const causes = [
      timeline.trackNetwork({
        method: 'GET',
        url: 'https://api.example.com/users/42/orders',
        durationMs: 2000,
      }),
      timeline.trackRender('StatsScreen', 600, 'update'),
      timeline.trackNavigation('Stats', 600),
      timeline.trackMemory(100, 180),
    ].filter((e): e is TimelineEvent => e !== null);
    const text = describeProblemCauses(causes);
    expect(text).toBe(
      'Possible cause: StatsScreen render (600ms) + navigation → Stats + Memory +80 MB',
    );
    expect(text).not.toContain('/');
    expect(text).not.toContain('GET');
  });

  it('is undefined when there is nothing to name', () => {
    const timeline = new Timeline({ now: () => 5, idFactory: () => 'x' });
    expect(describeProblemCauses([])).toBeUndefined();
    expect(
      describeProblemCauses([
        timeline.trackNetwork({ method: 'GET', url: '/a', durationMs: 5000 }),
      ]),
    ).toBeUndefined();
  });
});

describe('quiet marks', () => {
  beforeEach(() => resetQuiet());
  afterEach(() => resetQuiet());

  it('keep the documented values', () => {
    expect(PROBLEM_DELAY_MS).toBe(250);
    expect(PROBLEM_NEAR_MS).toBe(2_000);
    expect(PROBLEM_COOLDOWN_MS).toBe(30_000);
    expect(PROBLEM_QUIET_MS).toBe(2_000);
  });

  it('end exactly when the window is over', () => {
    markQuiet(2_000, 1_000);
    expect(isQuiet(2_999)).toBe(true);
    expect(isQuiet(3_000)).toBe(false);
  });

  it('are ignored after the clock steps back, and a fresh mark still counts', () => {
    markQuiet(2_000, 1_000_000);
    expect(isQuiet(1_000_000 - 600_000)).toBe(false);
    markQuiet(2_000, 400_000);
    expect(isQuiet(401_999)).toBe(true);
    expect(isQuiet(402_000)).toBe(false);
  });

  it('are not shortened by a shorter mark at the same time', () => {
    markQuiet(3_000, 1_000);
    markQuiet(2_000, 1_000);
    expect(isQuiet(3_999)).toBe(true);
  });
});

describe('ProblemReporter', () => {
  beforeEach(() => resetQuiet());
  afterEach(() => resetQuiet());

  describe('delivery', () => {
    it('is never synchronous and waits for the delay', () => {
      const h = harness();
      h.observe(h.timeline.trackFreeze(900));
      expect(h.delivered).toEqual([]);
      h.advance(PROBLEM_DELAY_MS - 1);
      expect(h.delivered).toEqual([]);
      h.advance(1);
      expect(h.delivered).toHaveLength(1);
    });

    it('delivers the whole payload for a frozen frame', () => {
      const h = harness();
      h.timeline.trackNavigation('Home');
      const event = h.observe(h.timeline.trackFreeze(900));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toEqual([
        {
          kind: 'frozen-frame',
          durationMs: 900,
          severity: 'error',
          message: 'Frozen frame (900 ms)',
          screen: 'Home',
          timestamp: event.timestamp,
          eventId: event.id,
        },
      ]);
    });

    it('delivers a batch in timestamp order, one timer for all', () => {
      const h = harness();
      h.at(1_000_100);
      h.observe(h.timeline.trackInteraction('tap', 400));
      h.at(1_000_050);
      h.observe(h.timeline.trackMemory(10, 90));
      expect(h.pending()).toBe(1);
      h.advance(PROBLEM_DELAY_MS + 100);
      expect(h.delivered.map((p) => p.kind)).toEqual([
        'memory-jump',
        'slow-interaction',
      ]);
    });

    it('keeps one draft per kind and screen, the worse severity wins', () => {
      const h = harness();
      h.observe(h.timeline.trackInteraction('a', 150, 'Home'));
      h.observe(h.timeline.trackInteraction('b', 500, 'Home'));
      h.observe(h.timeline.trackInteraction('c', 150, 'Home'));
      h.observe(h.timeline.trackInteraction('d', 150, 'Cart'));
      h.advance(PROBLEM_DELAY_MS);
      expect(
        h.delivered.map((p) => [
          p.screen,
          p.severity,
          'latencyMs' in p && p.latencyMs,
        ]),
      ).toEqual([
        ['Home', 'error', 500],
        ['Cart', 'warn', 150],
      ]);
    });

    it('keeps the first draft on equal severity', () => {
      const h = harness();
      h.observe(h.timeline.trackInteraction('a', 150, 'Home'));
      h.observe(h.timeline.trackInteraction('b', 180, 'Home'));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(1);
      expect(h.delivered[0]).toMatchObject({ latencyMs: 150 });
    });

    it('schedules nothing without a handler, and drops pending when it is removed', () => {
      const h = harness();
      h.reporter.setHandler(null);
      h.observe(h.timeline.trackFreeze(900));
      expect(h.pending()).toBe(0);
      h.reporter.setHandler(h.handler);
      h.observe(h.timeline.trackFreeze(900));
      expect(h.pending()).toBe(1);
      h.reporter.setHandler(null);
      expect(h.pending()).toBe(0);
      h.advance(10_000);
      expect(h.delivered).toEqual([]);
    });

    it('takes the cause when it delivers, not when it detects', () => {
      const h = harness();
      const causes: string[] = [];
      h.setDescribe(() => causes[0]);
      h.observe(h.timeline.trackFreeze(900));
      causes.push('Possible cause: App render (600ms)');
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered[0]?.cause).toBe('Possible cause: App render (600ms)');
    });

    it('omits cause when there is none, and survives a throwing describer', () => {
      const h = harness();
      h.setDescribe(() => {
        throw new Error('nope');
      });
      h.observe(h.timeline.trackFreeze(900));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(1);
      expect('cause' in (h.delivered[0] ?? {})).toBe(false);
    });
  });

  describe('observe', () => {
    it('never throws, whatever the event holds', () => {
      const h = harness();
      const hostile = {
        get type(): never {
          throw new Error('boom');
        },
      } as unknown as TimelineEvent;
      expect(() => h.reporter.observe(hostile)).not.toThrow();
    });
  });

  describe('fps rule', () => {
    it('drops an FPS drop that arrives with a freeze', () => {
      const h = harness();
      h.observe(h.timeline.trackFpsDrop(58, 20));
      h.observe(h.timeline.trackFreeze(900));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered.map((p) => p.kind)).toEqual(['frozen-frame']);
    });

    it('drops an FPS drop shortly after a render that the cooldown suppressed', () => {
      const h = harness();
      h.observe(h.timeline.trackRender('List', 300, 'update'));
      h.advance(PROBLEM_DELAY_MS);
      h.at(h.now() + 5_000);
      h.observe(h.timeline.trackRender('List', 300, 'update'));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(1);
      h.advance(300);
      h.observe(h.timeline.trackFpsDrop(58, 20));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(1);
    });

    it('delivers an FPS drop alone', () => {
      const h = harness();
      h.observe(h.timeline.trackFpsDrop(58, 40));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toMatchObject([
        { kind: 'fps-drop', fromFps: 58, toFps: 40, severity: 'warn' },
      ]);
    });

    // The memory jump is observed and not flushed, so the quiet window is not
    // involved: only the proximity rule decides.
    const fpsAfterMemory = (gapMs: number): string[] => {
      const h = harness();
      h.observe(h.timeline.trackMemory(10, 100));
      h.at(h.now() + gapMs);
      h.observe(h.timeline.trackFpsDrop(58, 40));
      h.advance(PROBLEM_DELAY_MS);
      return h.delivered.map((p) => p.kind);
    };

    it('drops an FPS drop exactly 2000 ms after the last other kind', () => {
      expect(fpsAfterMemory(2_000)).toEqual(['memory-jump']);
    });

    it('delivers an FPS drop 2001 ms after the last other kind', () => {
      expect(fpsAfterMemory(2_001)).toEqual(['memory-jump', 'fps-drop']);
    });

    it('drops an FPS drop stamped before the other kind', () => {
      const h = harness();
      const drop = h.timeline.trackFpsDrop(58, 40);
      h.at(h.now() + 500);
      h.observe(h.timeline.trackMemory(10, 100));
      h.observe(drop);
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered.map((p) => p.kind)).toEqual(['memory-jump']);
    });

    it('measures from the latest other kind, whatever the order they arrive in', () => {
      const h = harness();
      const start = h.now();
      h.at(start + 1_000);
      const later = h.timeline.trackMemory(10, 100);
      h.at(start);
      const earlier = h.timeline.trackInteraction('tap', 150, 'Home');
      h.observe(later);
      h.observe(earlier);
      h.at(start + 2_500);
      h.observe(h.timeline.trackFpsDrop(58, 40));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered.map((p) => p.kind)).not.toContain('fps-drop');
    });

    it('forgets the last other kind on reset()', () => {
      const h = harness();
      h.observe(h.timeline.trackInteraction('tap', 150, 'Home'));
      h.reporter.reset();
      h.at(h.now() + 500);
      h.observe(h.timeline.trackFpsDrop(58, 40));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered.map((p) => p.kind)).toEqual(['fps-drop']);
    });

    it('is not fooled by a clock that stepped back', () => {
      const h = harness();
      const start = h.now();
      h.observe(h.timeline.trackInteraction('tap', 150, 'Home'));
      h.at(start - 600_000);
      h.observe(h.timeline.trackFpsDrop(58, 40));
      h.advance(600_000 + PROBLEM_DELAY_MS);
      expect(h.delivered.map((p) => p.kind)).toEqual([
        'fps-drop',
        'slow-interaction',
      ]);
    });
  });

  describe('cooldown', () => {
    const slowTap = (
      h: ReturnType<typeof harness>,
      ms: number,
      screen = 'Home',
    ) => h.observe(h.timeline.trackInteraction('tap', ms, screen));

    it('allows one delivery per kind and screen per 30 s, counted from the delivery', () => {
      const h = harness();
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      const first = h.now();
      h.at(first + 30_000 - PROBLEM_DELAY_MS);
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      expect(h.now()).toBe(first + 30_000);
      expect(h.delivered).toHaveLength(2);
    });

    it('suppresses a repeat 1 ms short of 30 s', () => {
      const h = harness();
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      const first = h.now();
      h.at(first + 29_999 - PROBLEM_DELAY_MS);
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      expect(h.now()).toBe(first + 29_999);
      expect(h.delivered).toHaveLength(1);
    });

    it('lets a higher severity through, not a lower one', () => {
      const h = harness();
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(1);
      slowTap(h, 500);
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered.map((p) => p.severity)).toEqual(['warn', 'error']);
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      slowTap(h, 500);
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(2);
    });

    it('is per screen', () => {
      const h = harness();
      slowTap(h, 150, 'Home');
      h.advance(PROBLEM_DELAY_MS);
      slowTap(h, 150, 'Cart');
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered.map((p) => p.screen)).toEqual(['Home', 'Cart']);
    });

    it('treats a clock that went backwards as expired', () => {
      const h = harness();
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      h.at(h.now() - 60_000);
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(2);
    });

    it('does not deliver an already delivered problem again with the next batch', () => {
      const h = harness();
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      h.advance(31_000);
      h.observe(h.timeline.trackMemory(10, 90));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered.map((p) => p.kind)).toEqual([
        'slow-interaction',
        'memory-jump',
      ]);
    });

    it('is forgotten by reset()', () => {
      const h = harness();
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      h.reporter.reset();
      slowTap(h, 150);
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(2);
    });
  });

  describe('quiet window', () => {
    it('ignores render, FPS and frozen problems while quiet, not tap or memory ones', () => {
      const h = harness();
      markQuiet(PROBLEM_QUIET_MS, h.now());
      h.observe(h.timeline.trackFreeze(900));
      h.observe(h.timeline.trackFpsDrop(58, 20));
      h.observe(h.timeline.trackRender('List', 300, 'update'));
      expect(h.pending()).toBe(0);
      h.observe(h.timeline.trackInteraction('tap', 400, 'Home'));
      h.observe(h.timeline.trackMemory(10, 90));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered.map((p) => p.kind)).toEqual([
        'slow-interaction',
        'memory-jump',
      ]);
    });

    it('considers them again when the window is over', () => {
      const h = harness();
      markQuiet(PROBLEM_QUIET_MS, h.now());
      h.advance(PROBLEM_QUIET_MS - 1);
      h.observe(h.timeline.trackFreeze(900));
      expect(h.pending()).toBe(0);
      h.advance(1);
      h.observe(h.timeline.trackFreeze(900));
      expect(h.pending()).toBe(1);
    });

    it('lasts 2000 ms after a handler call', () => {
      const h = harness();
      h.observe(h.timeline.trackInteraction('tap', 400, 'Home'));
      h.advance(PROBLEM_DELAY_MS);
      const delivery = h.now();
      h.at(delivery + 1_999);
      h.observe(h.timeline.trackRender('List', 300, 'update'));
      expect(h.pending()).toBe(0);
      h.at(delivery + 2_000);
      h.observe(h.timeline.trackRender('List', 300, 'update'));
      expect(h.pending()).toBe(1);
    });

    it('is extended by the time a handler takes', () => {
      const h = harness();
      h.reporter.setHandler((problem) => {
        h.delivered.push(problem);
        h.at(h.now() + 1_500);
      });
      h.observe(h.timeline.trackInteraction('tap', 400, 'Home'));
      // advance() ends by setting the clock, so allow for what the handler adds.
      h.advance(PROBLEM_DELAY_MS + 1_500);
      expect(h.delivered).toHaveLength(1);
      h.at(h.now() + 1_000);
      h.observe(h.timeline.trackRender('List', 300, 'update'));
      expect(h.pending()).toBe(0);
    });

    it('does not outlast a clock that stepped back', () => {
      const h = harness();
      h.observe(h.timeline.trackFreeze(900));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(1);
      h.at(h.now() - 600_000);
      h.observe(h.timeline.trackRender('List', 300, 'update'));
      expect(h.pending()).toBe(1);
    });

    it('is entered after a handler call', () => {
      const h = harness();
      h.observe(h.timeline.trackInteraction('tap', 400, 'Home'));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.delivered).toHaveLength(1);
      h.observe(h.timeline.trackRender('List', 300, 'update'));
      expect(h.pending()).toBe(0);
      h.advance(PROBLEM_QUIET_MS);
      h.observe(h.timeline.trackRender('List', 300, 'update'));
      expect(h.pending()).toBe(1);
    });
  });

  describe('a throwing handler', () => {
    it('does not stop the batch and reports once per cycle', () => {
      const h = harness();
      const seen: string[] = [];
      h.reporter.setHandler((problem) => {
        seen.push(problem.kind);
        throw new Error('tracker down');
      });
      h.observe(h.timeline.trackMemory(10, 90));
      h.observe(h.timeline.trackInteraction('tap', 400, 'Home'));
      expect(() => h.advance(PROBLEM_DELAY_MS)).not.toThrow();
      expect(seen).toEqual(['memory-jump', 'slow-interaction']);
      expect(h.handlerErrors).toEqual(['memory-jump']);

      h.advance(PROBLEM_COOLDOWN_MS);
      h.observe(h.timeline.trackMemory(10, 90));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.handlerErrors).toHaveLength(1);

      h.reporter.reset();
      h.observe(h.timeline.trackMemory(10, 90));
      h.advance(PROBLEM_DELAY_MS);
      expect(h.handlerErrors).toHaveLength(2);
    });

    it('survives an error handler that throws too', () => {
      let called = 0;
      const reporter = new ProblemReporter({
        schedule: (run) => {
          run();
          return () => {};
        },
        onHandlerError: () => {
          called++;
          throw new Error('row failed');
        },
      });
      reporter.setHandler(() => {
        throw new Error('x');
      });
      const timeline = new Timeline();
      expect(() =>
        reporter.observe(timeline.trackMemory(10, 90)),
      ).not.toThrow();
      expect(called).toBe(1);
    });
  });

  describe('reset()', () => {
    it('cancels what is waiting', () => {
      const h = harness();
      h.observe(h.timeline.trackFreeze(900));
      h.reporter.reset();
      expect(h.pending()).toBe(0);
      h.advance(10_000);
      expect(h.delivered).toEqual([]);
    });

    it('called from the handler aborts the rest of the batch', () => {
      const h = harness();
      const seen: string[] = [];
      h.reporter.setHandler((problem) => {
        seen.push(problem.kind);
        h.reporter.reset();
      });
      h.observe(h.timeline.trackMemory(10, 90));
      h.observe(h.timeline.trackInteraction('tap', 400, 'Home'));
      h.advance(PROBLEM_DELAY_MS);
      expect(seen).toEqual(['memory-jump']);
      expect(h.pending()).toBe(0);
    });

    it('removing the handler from the handler aborts the rest of the batch', () => {
      const h = harness();
      const seen: string[] = [];
      h.reporter.setHandler((problem) => {
        seen.push(problem.kind);
        h.reporter.setHandler(null);
      });
      h.observe(h.timeline.trackMemory(10, 90));
      h.observe(h.timeline.trackInteraction('tap', 400, 'Home'));
      h.advance(PROBLEM_DELAY_MS);
      expect(seen).toEqual(['memory-jump']);
    });
  });
});
