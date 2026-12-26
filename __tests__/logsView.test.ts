import type { ConsoleLogEntry } from '../src/core/types';
import {
  MAX_COPY_CHARS,
  countProblems,
  filterLogs,
  formatLogsForCopy,
} from '../src/ui/panel/logsView';

const entry = (
  seq: number,
  level: ConsoleLogEntry['level'],
  message: string,
): ConsoleLogEntry => ({
  id: `l${seq}`,
  seq,
  timestamp: 1_000 * seq,
  level,
  message,
});

describe('logsView', () => {
  const logs = [
    entry(1, 'log', 'Cart loaded'),
    entry(2, 'warn', 'slow cart'),
    entry(3, 'error', 'payment failed'),
  ];

  it('filters newest first by level and by case-insensitive text', () => {
    expect(filterLogs(logs, 'all', '').map((e) => e.seq)).toEqual([3, 2, 1]);
    expect(filterLogs(logs, 'all', ' CART ').map((e) => e.seq)).toEqual([2, 1]);
    expect(filterLogs(logs, 'warn', 'cart').map((e) => e.seq)).toEqual([2]);
    expect(filterLogs(logs, 'debug', '')).toEqual([]);
  });

  it('counts only warn and error lines', () => {
    expect(countProblems(logs)).toBe(2);
    expect(countProblems([])).toBe(0);
  });

  it('copies oldest first and keeps the newest lines when over the cap', () => {
    const rows = [entry(3, 'log', 'c'), entry(2, 'log', 'b')];
    expect(formatLogsForCopy(rows).split('\n')).toEqual([
      expect.stringMatching(/ LOG b$/),
      expect.stringMatching(/ LOG c$/),
    ]);

    const big = 'x'.repeat(2_000);
    const many = Array.from({ length: 300 }, (_, i) =>
      entry(300 - i, 'log', big),
    );
    const out = formatLogsForCopy(many);
    expect(out.length).toBeLessThanOrEqual(MAX_COPY_CHARS);
    expect(out.split('\n').length).toBeLessThan(300);
    expect(out.endsWith(big)).toBe(true);
  });
});
