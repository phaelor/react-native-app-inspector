import { act, fireEvent, render, within } from '@testing-library/react-native';
import { Modal } from 'react-native';
import { InspectorModal } from '../src/ui';
import { AppInspector } from '../src/core';
import { buildExport, exportSession } from '../src/export';
import type { ConsoleLevel, ConsoleLogEntry } from '../src/core/types';
import {
  resetController,
  seedPreviousSession,
} from './helpers/previousSession';
import { goBack, openSection } from './helpers/shell';

let nextSeq = 1;

function line(
  level: ConsoleLevel,
  message: string,
  over: Partial<ConsoleLogEntry> = {},
): ConsoleLogEntry {
  const seq = nextSeq++;
  return {
    id: `log-${seq}`,
    seq,
    timestamp: Date.UTC(2026, 11, 20, 10, 0, seq),
    level,
    message,
    ...over,
  };
}

function push(...entries: ConsoleLogEntry[]): void {
  act(() => {
    AppInspector.getStore().pushLogs(entries);
  });
}

function scrollTo(list: ReturnType<typeof render>['getByTestId'], y: number) {
  fireEvent.scroll(list('inspector-logs-list'), {
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 300, height: 3000 },
      layoutMeasurement: { width: 300, height: 600 },
    },
  });
}

describe('Logs tab', () => {
  beforeEach(() => {
    nextSeq = 1;
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
  });

  it('can be the first tab and explains an empty buffer', () => {
    const { getByText, getByTestId } = render(
      <InspectorModal visible initialTab="logs" />,
    );
    expect(
      getByText(
        'No console output yet. Calls to console.log/warn/error appear here.',
      ),
    ).toBeTruthy();
    expect(getByTestId('inspector-logs-list')).toBeTruthy();
    expect(getByTestId('inspector-logs-search').props.placeholder).toBe(
      'Search logs…',
    );
  });

  it('says so when console capture is switched off', () => {
    AppInspector.configure({ modules: { logs: false } });
    const { getByText } = render(<InspectorModal visible initialTab="logs" />);
    expect(getByText(/Console capture is off/)).toBeTruthy();
  });

  it('lists lines newest first with a level label, and counts warn and error on the tab', () => {
    const { getByText, getAllByTestId, getByTestId } = render(
      <InspectorModal visible initialTab="timeline" />,
    );
    push(
      line('log', 'first'),
      line('warn', 'second'),
      line('error', 'third'),
      line('debug', 'fourth'),
    );
    openSection('logs');

    const rows = getAllByTestId(/^inspector-logs-row-/);
    expect(
      rows.map((row) => within(row).getAllByText(/./)[1]?.props.children),
    ).toEqual(['DEBUG', 'ERROR', 'WARN', 'LOG']);
    expect(within(rows[0]!).getByText('fourth')).toBeTruthy();
    expect(getByTestId('inspector-logs-row-log-1')).toBeTruthy();
    goBack();
    expect(getByText('2 problems')).toBeTruthy();
  });

  it('narrows by level and by search, and says when nothing matches', () => {
    const { getByText, getByTestId, queryByText } = render(
      <InspectorModal visible initialTab="logs" />,
    );
    push(
      line('log', 'cart loaded'),
      line('warn', 'slow cart'),
      line('error', 'payment failed'),
    );

    fireEvent.press(getByTestId('inspector-logs-filter-warn'));
    expect(
      getByTestId('inspector-logs-filter-warn').props.accessibilityState,
    ).toEqual({ selected: true });
    expect(getByText('slow cart')).toBeTruthy();
    expect(queryByText('cart loaded')).toBeNull();
    expect(queryByText('payment failed')).toBeNull();

    fireEvent.press(getByTestId('inspector-logs-filter-all'));
    fireEvent.changeText(getByTestId('inspector-logs-search'), 'CART');
    expect(getByText('cart loaded')).toBeTruthy();
    expect(getByText('slow cart')).toBeTruthy();
    expect(queryByText('payment failed')).toBeNull();

    fireEvent.changeText(getByTestId('inspector-logs-search'), 'zzz');
    expect(getByText('No log lines match this filter.')).toBeTruthy();
  });

  it('opens the full line, keeps it while new lines arrive, and goes back', () => {
    const setString = jest.fn();
    AppInspector.configure({ clipboard: { setString } });
    const { getByText, getByTestId, queryByText, getByLabelText } = render(
      <InspectorModal visible initialTab="logs" />,
    );
    push(line('error', 'boom\nsecond line', { screen: 'Checkout' }));
    fireEvent.press(getByTestId('inspector-logs-row-log-1'));

    expect(getByLabelText('Back to Logs')).toBeTruthy();
    expect(getByText('Checkout')).toBeTruthy();
    expect(getByText('boom\nsecond line')).toBeTruthy();

    push(line('log', 'arrived later'));
    expect(getByText('boom\nsecond line')).toBeTruthy();
    expect(queryByText('arrived later')).toBeNull();

    fireEvent.press(getByTestId('inspector-logs-copy'));
    expect(setString).toHaveBeenCalledWith('boom\nsecond line');

    goBack();
    expect(getByText('arrived later')).toBeTruthy();
  });

  it('system back leaves the detail before closing the modal', () => {
    const onClose = jest.fn();
    const { getByTestId, queryByLabelText, UNSAFE_getByType } = render(
      <InspectorModal visible initialTab="logs" onClose={onClose} />,
    );
    push(line('log', 'one'));
    fireEvent.press(getByTestId('inspector-logs-row-log-1'));

    act(() => UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).not.toHaveBeenCalled();
    expect(queryByLabelText('Back to Logs')).toBeNull();

    // The section, then the overview beneath it.
    act(() => UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).not.toHaveBeenCalled();
    act(() => UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says when the open line was pushed out of the buffer', () => {
    AppInspector.configure({ maxEntries: 3 });
    const { getByText, getByTestId } = render(
      <InspectorModal visible initialTab="logs" />,
    );
    push(line('log', 'a'), line('log', 'b'), line('log', 'c'));
    fireEvent.press(getByTestId('inspector-logs-row-log-1'));
    push(line('log', 'd'), line('log', 'e'));

    expect(getByText('Entry rolled out of the buffer.')).toBeTruthy();
    goBack();
    expect(getByText('e')).toBeTruthy();
  });

  it('freezes the list while scrolled away and offers a jump back to the newest', () => {
    const { getByTestId, queryByTestId, queryByText, getByText } = render(
      <InspectorModal visible initialTab="logs" />,
    );
    push(line('log', 'older'));
    scrollTo(getByTestId, 300);
    push(line('log', 'fresh 1'), line('log', 'fresh 2'));

    expect(queryByText('fresh 1')).toBeNull();
    expect(getByText('2 new')).toBeTruthy();
    // Floats over the list only, never over the level chips above it.
    let area = getByTestId('inspector-logs-new').parent;
    while (area && !within(area).queryByTestId('inspector-logs-list')) {
      area = area.parent;
    }
    expect(area).not.toBeNull();
    expect(
      area && within(area).queryByTestId('inspector-logs-filter-all'),
    ).toBeNull();

    fireEvent.press(getByTestId('inspector-logs-new'));
    expect(getByText('fresh 2')).toBeTruthy();
    expect(queryByTestId('inspector-logs-new')).toBeNull();
  });

  it('releases the freeze when the reader scrolls back to the top', () => {
    const { getByTestId, queryByTestId, getByText } = render(
      <InspectorModal visible initialTab="logs" />,
    );
    push(line('log', 'older'));
    scrollTo(getByTestId, 300);
    push(line('log', 'fresh'));
    expect(getByTestId('inspector-logs-new')).toBeTruthy();

    scrollTo(getByTestId, 0);
    expect(queryByTestId('inspector-logs-new')).toBeNull();
    expect(getByText('fresh')).toBeTruthy();
  });

  it('forgets the frozen rows when the logs are cleared', () => {
    const { getByTestId, queryAllByTestId } = render(
      <InspectorModal visible initialTab="logs" />,
    );
    push(line('log', 'one'), line('log', 'two'));
    scrollTo(getByTestId, 400);
    act(() => AppInspector.clear());
    expect(queryAllByTestId(/^inspector-logs-row-/)).toHaveLength(0);
    push(line('log', 'three'));
    expect(queryAllByTestId(/^inspector-logs-row-/)).toHaveLength(1);
  });

  it('keeps the held position after a detail opened from a frozen list', () => {
    const { getByTestId, queryByText } = render(
      <InspectorModal visible initialTab="logs" />,
    );
    push(line('log', 'one'), line('log', 'two'));
    scrollTo(getByTestId, 400);
    fireEvent.press(getByTestId('inspector-logs-row-log-1'));
    push(line('log', 'three'));
    goBack();
    // The list stayed where it was, so the new line waits behind the pill.
    expect(queryByText('three')).toBeNull();
    expect(getByTestId('inspector-logs-new')).toBeTruthy();
  });

  it('keeps the exact text of every line out of Copy all when it holds a secret', () => {
    const setString = jest.fn();
    AppInspector.configure({ clipboard: { setString } });
    const { getByTestId } = render(
      <InspectorModal visible initialTab="logs" />,
    );
    push(line('log', 'one'), line('warn', 'two'));
    fireEvent.press(getByTestId('inspector-logs-copy-all'));
    const copied = String(setString.mock.calls[0]?.[0]);
    expect(copied.split('\n')).toHaveLength(2);
    expect(copied.split('\n')[0]).toMatch(/ LOG one$/);
    expect(copied.split('\n')[1]).toMatch(/ WARN two$/);
  });

  describe('with real capture', () => {
    const spies: jest.SpyInstance[] = [];

    beforeEach(() => {
      jest.useFakeTimers();
      for (const method of ['log', 'warn'] as const) {
        spies.push(jest.spyOn(console, method).mockImplementation(() => {}));
      }
    });

    afterEach(() => {
      AppInspector.stop();
      spies.splice(0).forEach((spy) => spy.mockRestore());
      jest.useRealTimers();
    });

    it('never shows, copies or lists a secret that was logged', () => {
      const setString = jest.fn();
      AppInspector.configure({ clipboard: { setString } });
      AppInspector.start();
      const { getByTestId, getByText, queryByText } = render(
        <InspectorModal visible initialTab="logs" />,
      );
      console.log('Authorization: Bearer SENTINEL_BEARER', {
        password: 'SENTINEL_PASSWORD',
      });
      console.warn(
        'url https://u:SENTINEL_USERINFO@a.com/x?token=SENTINEL_QUERY',
      );
      act(() => {
        jest.advanceTimersByTime(250);
      });

      expect(queryByText(/SENTINEL/)).toBeNull();
      fireEvent.press(getByTestId('inspector-logs-copy-all'));
      fireEvent.press(getByText(/Authorization/));
      fireEvent.press(getByTestId('inspector-logs-copy'));
      expect(setString).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(setString.mock.calls)).not.toMatch(/SENTINEL/);
      expect(JSON.stringify(AppInspector.getSnapshot())).not.toMatch(
        /SENTINEL/,
      );
    });
  });
});

describe('tab search placeholders', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  it.each([
    ['timeline', 'Search events…'],
    ['network', 'Search requests…'],
    ['logs', 'Search logs…'],
    ['interactions', 'Search taps…'],
    ['storage', 'Search keys…'],
  ] as const)('%s tab asks for %s', (tab, placeholder) => {
    const { getByPlaceholderText } = render(
      <InspectorModal visible initialTab={tab} />,
    );
    expect(getByPlaceholderText(placeholder)).toBeTruthy();
  });
});

describe('Logs tab in replay', () => {
  const T = Date.UTC(2026, 11, 20, 10, 0, 0);

  beforeEach(() => {
    nextSeq = 1;
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
  });
  afterEach(() => resetController());

  const rowIds = (api: ReturnType<typeof render>): string[] =>
    (
      api.getByTestId('inspector-logs-list').props.data as ConsoleLogEntry[]
    ).map((entry) => entry.message);

  function seedLive(): void {
    act(() => {
      AppInspector.getTimeline().add({
        type: 'action',
        label: 'early',
        severity: 'info',
        timestamp: T,
      });
      AppInspector.getTimeline().add({
        type: 'action',
        label: 'late',
        severity: 'info',
        timestamp: T + 2000,
      });
    });
    push(
      line('warn', 'first', { timestamp: T + 1000 }),
      line('error', 'second', { timestamp: T + 3000 }),
    );
  }

  it('shows the lines and the badge as of the cursor', () => {
    seedLive();
    const api = render(<InspectorModal visible initialTab="logs" />);
    fireEvent.press(api.getByTestId('inspector-pause-toggle'));
    expect(rowIds(api)).toEqual(['second', 'first']);
    fireEvent.press(api.getByTestId('inspector-scrubber-prev'));
    expect(rowIds(api)).toEqual(['first']);
    fireEvent.press(api.getByTestId('inspector-scrubber-prev'));
    expect(rowIds(api)).toEqual([]);
    expect(api.getByText('No console output before this moment.')).toBeTruthy();
  });

  it('keeps held rows through a pause and drops them when the cursor moves', () => {
    seedLive();
    const api = render(<InspectorModal visible initialTab="logs" />);
    scrollTo(api.getByTestId, 400);
    push(line('log', 'third', { timestamp: T + 4000 }));
    expect(rowIds(api)).toEqual(['second', 'first']);
    fireEvent.press(api.getByTestId('inspector-pause-toggle'));
    expect(rowIds(api)).toEqual(['second', 'first']);
    expect(api.getByTestId('inspector-logs-new')).toBeTruthy();
    fireEvent.press(api.getByTestId('inspector-scrubber-prev'));
    expect(rowIds(api)).toEqual(['first']);
    expect(api.queryByTestId('inspector-logs-new')).toBeNull();
  });

  it('closes a detail when the cursor moves before its line', () => {
    seedLive();
    const api = render(<InspectorModal visible initialTab="logs" />);
    fireEvent.press(api.getByTestId('inspector-pause-toggle'));
    fireEvent.press(api.getByTestId('inspector-logs-row-log-2'));
    expect(api.getByLabelText('Back to Logs')).toBeTruthy();
    fireEvent.press(api.getByTestId('inspector-scrubber-prev'));
    expect(rowIds(api)).toEqual(['first']);
  });

  async function openSaved(logs?: ConsoleLogEntry[]) {
    await seedPreviousSession({
      startedAt: T,
      events: [
        {
          id: 'e1',
          type: 'action',
          label: 'tap',
          severity: 'info',
          timestamp: T + 1000,
          sinceStartMs: 1000,
        },
      ],
      logs,
    });
    const api = render(<InspectorModal visible initialTab="settings" />);
    fireEvent.press(api.getByTestId('inspector-previous-session-row'));
    openSection('logs');
    return api;
  }

  it('marks the lines a saved session keeps without their text', async () => {
    const api = await openSaved([
      line('log', 'private', { timestamp: T + 1000 }),
      line('error', 'boom', { timestamp: T + 2000 }),
    ]);
    expect(rowIds(api)).toEqual(['boom', '']);
    expect(api.getByText('Text not saved')).toBeTruthy();
    expect(
      api.getByText('Only warnings and errors are saved with their text.'),
    ).toBeTruthy();
    fireEvent.press(api.getByTestId('inspector-logs-row-log-1'));
    expect(api.getByText('Text not saved')).toBeTruthy();
    expect(api.queryByTestId('inspector-logs-copy')).toBeNull();
  });

  it('tells a session without a log slice from an empty one', async () => {
    const api = await openSaved(undefined);
    expect(
      api.getByText('Console output was not saved with this session.'),
    ).toBeTruthy();
    expect(
      api.queryByText('Only warnings and errors are saved with their text.'),
    ).toBeNull();
  });

  it('exports the log slice only when the session has one', () => {
    const base = {
      version: 2,
      savedAt: 2,
      session: 's',
      startedAt: 1,
      events: [],
      reason: 'fatal',
    } as const;
    const logs = [line('warn', 'w')];
    expect(buildExport({ ...base, events: [], logs }).logs).toEqual(logs);
    expect('logs' in JSON.parse(exportSession({ ...base, events: [] }))).toBe(
      false,
    );
  });
});
