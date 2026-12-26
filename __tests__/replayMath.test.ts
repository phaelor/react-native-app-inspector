import {
  RAIL_INSET,
  bucketTicks,
  snapToMark,
  stepTarget,
  tToX,
  xToT,
} from '../src/ui/replay/math';
import {
  formatClock,
  formatDate,
  formatSpan,
  formatTime,
  primaryReadout,
  secondaryReadout,
  spokenReadout,
  spokenSpan,
} from '../src/ui/replay/format';

const range = { start: 1000, end: 11_000 };
// 10 s over a 220 pt band: rail 200 pt, 20 ms per point.
const W = 200 + 2 * RAIL_INSET;

describe('x to T', () => {
  it('maps the rail linearly and clamps outside it', () => {
    expect(xToT(RAIL_INSET, W, range)).toBe(1000);
    expect(xToT(W - RAIL_INSET, W, range)).toBe(11_000);
    expect(xToT(RAIL_INSET + 100, W, range)).toBe(6000);
    expect(xToT(-50, W, range)).toBe(1000);
    expect(xToT(W + 50, W, range)).toBe(11_000);
  });

  it('round-trips', () => {
    expect(tToX(xToT(77, W, range), W, range)).toBeCloseTo(77, 6);
  });

  it('survives an empty range or a band narrower than its insets', () => {
    expect(xToT(40, W, { start: 5, end: 5 })).toBe(5);
    expect(xToT(40, 12, range)).toBe(1000);
    expect(tToX(5, 12, range)).toBe(RAIL_INSET);
  });
});

describe('tap snap', () => {
  const marks = {
    crashes: [6000],
    problems: [6000, 3000, 9000],
    screens: [3030, 6120],
  };

  it('snaps to the nearest mark within 12 pt', () => {
    // 3000 is at x=50, 3030 at 50.6, 6000 at 110, 6120 at 112.4.
    expect(snapToMark(51, W, range, marks)).toBe(3030);
    expect(snapToMark(60, W, range, marks)).toBe(3030);
    expect(snapToMark(112, W, range, marks)).toBe(6120);
  });

  it('does not snap beyond 12 pt', () => {
    expect(snapToMark(30, W, range, marks)).toBeNull();
    expect(snapToMark(130, W, range, marks)).toBeNull();
  });

  it('prefers a crash over a problem and a problem over a screen at a tie', () => {
    expect(snapToMark(tToX(6000, W, range), W, range, marks)).toBe(6000);
    const tie = { crashes: [], problems: [4000], screens: [4000] };
    expect(snapToMark(tToX(4000, W, range), W, range, tie)).toBe(4000);
    const px = (t: number) => tToX(t, W, range);
    // A closer screen beats a farther problem.
    const near = { crashes: [], problems: [4000], screens: [4100] };
    expect(snapToMark(px(4100) + 0.1, W, range, near)).toBe(4100);
  });

  it('has nothing to snap to without marks', () => {
    expect(
      snapToMark(50, W, range, { crashes: [], problems: [], screens: [] }),
    ).toBeNull();
  });
});

describe('ticks', () => {
  it('keeps one tick per 3 pt per lane and lets a crash win', () => {
    // 20 ms per pt: these three land in one bucket.
    const ticks = bucketTicks(
      { crashes: [6010], problems: [6000, 6020], screens: [] },
      W,
      range,
    );
    expect(ticks).toHaveLength(1);
    expect(ticks[0]).toMatchObject({ kind: 'crash', t: 6010 });
  });

  it('keeps problems and screens in separate lanes', () => {
    const ticks = bucketTicks(
      { crashes: [], problems: [6000], screens: [6000] },
      W,
      range,
    );
    expect(ticks.map((t) => t.kind).sort()).toEqual(['problem', 'screen']);
  });

  it('collapses a burst but not distant marks', () => {
    const burst = Array.from({ length: 50 }, (_, i) => 4000 + i);
    const ticks = bucketTicks(
      { crashes: [], problems: [...burst, 9000], screens: [] },
      W,
      range,
    );
    expect(ticks.map((t) => t.t)).toEqual([4000, 9000]);
  });
});

describe('step targets', () => {
  const steps = [2000, 5000, 5000.5, 9000];

  it('moves to the neighbouring step', () => {
    expect(stepTarget(-1, 9000, steps, range)).toBe(5000.5);
    expect(stepTarget(1, 5000, steps, range)).toBe(5000.5);
    expect(stepTarget(-1, 5500, steps, range)).toBe(5000.5);
    expect(stepTarget(1, 5500, steps, range)).toBe(9000);
  });

  it('reaches the ends of the range, then stops', () => {
    expect(stepTarget(1, 9000, steps, range)).toBe(11_000);
    expect(stepTarget(1, 11_000, steps, range)).toBeNull();
    expect(stepTarget(-1, 2000, steps, range)).toBe(1000);
    expect(stepTarget(-1, 1000, steps, range)).toBeNull();
  });

  it('moves a second at a time with nothing recorded', () => {
    expect(stepTarget(1, 3000, [], range)).toBe(4000);
    expect(stepTarget(-1, 3000, [], range)).toBe(2000);
    expect(stepTarget(1, 10_500, [], range)).toBe(11_000);
  });
});

describe('readout copy', () => {
  // Built from local-time parts so the expectations hold in every zone.
  const at = (h: number, m: number, s: number, ms = 0) =>
    new Date(2026, 11, 12, h, m, s, ms).getTime();
  const sameDay = at(18, 0, 0);

  it('formats spans', () => {
    expect(formatSpan(0)).toBe('0.0 s');
    expect(formatSpan(12_400)).toBe('12.4 s');
    expect(formatSpan(59_940)).toBe('59.9 s');
    expect(formatSpan(59_950)).toBe('1 min 00 s');
    expect(formatSpan(185_000)).toBe('3 min 05 s');
    expect(formatSpan(3_840_000)).toBe('1 h 04 min');
    expect(formatSpan(-5)).toBe('0.0 s');
  });

  it('speaks spans in words', () => {
    expect(spokenSpan(12_400)).toBe('12.4 seconds');
    expect(spokenSpan(61_000)).toBe('1 minute 1 second');
    expect(spokenSpan(3_840_000)).toBe('1 hour 4 minutes');
  });

  it('formats the clock, 24 hour, with tenths', () => {
    expect(formatClock(at(14, 3, 27, 456))).toBe('14:03:27.4');
    expect(formatClock(at(0, 5, 9, 99))).toBe('00:05:09.0');
    expect(formatTime(at(9, 7, 59))).toBe('09:07');
  });

  it('names the date only when it is not today', () => {
    expect(formatDate(at(9, 0, 0), sameDay)).toBeNull();
    expect(formatDate(at(9, 0, 0) - 86_400_000 * 3, sameDay)).toBe('9 Dec');
    expect(formatDate(new Date(2025, 11, 12, 9).getTime(), sameDay)).toBe(
      '12 Dec 2025',
    );
  });

  it('puts the screen and the date on the second line', () => {
    const t = at(14, 3, 27, 400);
    expect(secondaryReadout(t, null, sameDay)).toBe('14:03:27.4');
    expect(secondaryReadout(t, 'Checkout', sameDay)).toBe(
      '14:03:27.4 · on Checkout',
    );
    expect(secondaryReadout(t - 86_400_000, 'Home', sameDay)).toBe(
      '11 Dec 14:03:27.4 · on Home',
    );
  });

  describe('first line', () => {
    const live = { origin: 'live', crash: null } as const;
    const crashed = {
      origin: 'previous',
      crash: { at: 5000, message: 'boom' },
    } as const;
    const saved = { origin: 'previous', crash: null } as const;

    it('counts back from the pause', () => {
      expect(primaryReadout(live, 10_000, 10_000)).toBe('At pause');
      expect(primaryReadout(live, 9960, 10_000)).toBe('At pause');
      expect(primaryReadout(live, 7600, 10_000)).toBe('2.4 s before pause');
    });

    it('counts either way from the crash', () => {
      expect(primaryReadout(crashed, 5020, 9000)).toBe('At the crash');
      expect(primaryReadout(crashed, 2600, 9000)).toBe(
        '2.4 s before the crash',
      );
      expect(primaryReadout(crashed, 7500, 9000)).toBe('2.5 s after the crash');
    });

    it('counts back from the last save without a crash', () => {
      expect(primaryReadout(saved, 9000, 9000)).toBe('At the last save');
      expect(primaryReadout(saved, 6600, 9000)).toBe(
        '2.4 s before the last save',
      );
    });

    it('speaks it in full words with the time, screen and event', () => {
      const t = at(14, 3, 27, 400);
      const crash = {
        origin: 'previous',
        crash: { at: t + 90_000, message: '' },
      } as const;
      expect(spokenReadout(crash, t, t + 90_000, 'Checkout', 'Tap Pay')).toBe(
        '1 minute 30 seconds before the crash, 14:03:27, on Checkout, Tap Pay',
      );
    });
  });
});
