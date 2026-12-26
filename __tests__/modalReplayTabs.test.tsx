import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppInspector } from '../src/core';
import type {
  NetworkLogEntry,
  PerformanceSample,
  TimelineEvent,
} from '../src/core/types';
import { FlatList, StyleSheet } from 'react-native';
import { InspectorModal } from '../src/ui';
import {
  resetController,
  seedPreviousSession,
} from './helpers/previousSession';
import { goBack, openSection } from './helpers/shell';

type EventInput = Parameters<
  ReturnType<typeof AppInspector.getTimeline>['add']
>[0];

function addEvent(input: EventInput): void {
  act(() => {
    AppInspector.getTimeline().add(input);
  });
}

function pushRequest(entry: Partial<NetworkLogEntry> & { id: string }): void {
  act(() => {
    AppInspector.getStore().pushNetwork({
      method: 'GET',
      url: `https://api.example.com/${entry.id}`,
      startedAt: Date.now(),
      ...entry,
    });
  });
}

function pushSample(over: Partial<PerformanceSample>): void {
  act(() => {
    AppInspector.getStore().pushPerformance({
      timestamp: Date.now(),
      jsFps: 58,
      uiFps: 0,
      jankyFrames: 0,
      longestFrameMs: 20,
      ...over,
    });
  });
}

const press = (testID: string): void => {
  fireEvent.press(screen.getByTestId(testID));
};
const SECTIONS = {
  Timeline: 'timeline',
  Network: 'network',
  Logs: 'logs',
  Taps: 'interactions',
  Perf: 'performance',
  Screens: 'screens',
  Push: 'push',
  Storage: 'storage',
  Startup: 'startup',
  Settings: 'settings',
} as const;

const tab = (label: keyof typeof SECTIONS): void => {
  openSection(SECTIONS[label]);
};

afterEach(() => {
  jest.restoreAllMocks();
  resetController();
});

describe('<InspectorModal /> tabs as of the cursor', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  it('explains an event from the events seen at the cursor', () => {
    const t = Date.now();
    addEvent({
      type: 'render',
      label: 'Cart',
      severity: 'warn',
      durationMs: 300,
      timestamp: t - 5500,
    });
    addEvent({
      type: 'error',
      label: 'Boom',
      severity: 'error',
      timestamp: t - 5000,
    });
    addEvent({
      type: 'error',
      label: 'Later',
      severity: 'error',
      timestamp: t - 1000,
    });
    render(<InspectorModal visible initialTab="timeline" />);
    expect(screen.queryByText(/Possible cause/)).toBeNull();

    press('inspector-pause-toggle');
    press('inspector-scrubber-prev');
    press('inspector-scrubber-prev');
    expect(screen.queryByText('Later')).toBeNull();
    expect(
      screen.getByText(/Possible cause: Cart render \(300 ms\)/),
    ).toBeTruthy();
    fireEvent.press(screen.getByText('Boom'));
    expect(
      screen.getByText(/Possible cause: Cart render \(300 ms\)/),
    ).toBeTruthy();
  });

  it('still explains the latest problem in the live view', () => {
    const t = Date.now();
    addEvent({
      type: 'network',
      label: 'GET /slow',
      severity: 'warn',
      durationMs: 1500,
      timestamp: t - 1800,
    });
    addEvent({
      type: 'error',
      label: 'Boom',
      severity: 'error',
      timestamp: t - 1000,
    });
    render(<InspectorModal visible initialTab="timeline" />);
    expect(
      screen.getByText(/Possible cause: GET \/slow \(1.50 s\)/),
    ).toBeTruthy();
  });

  describe('Network', () => {
    // A request that ran from t-3000 to t-1000 and got no response.
    const arrange = (): void => {
      const t = Date.now();
      addEvent({ type: 'lifecycle', label: 'A', timestamp: t - 4000 });
      addEvent({ type: 'lifecycle', label: 'B', timestamp: t - 2500 });
      addEvent({ type: 'lifecycle', label: 'C', timestamp: t - 500 });
      pushRequest({ id: 'slow', startedAt: t - 3000, durationMs: 2000 });
      render(<InspectorModal visible initialTab="network" />);
      press('inspector-pause-toggle');
    };

    it('lists a request that was still running as pending, never as failed', () => {
      arrange();
      expect(screen.getByText('ERR')).toBeTruthy();
      goBack();
      expect(screen.getByText('1 failed')).toBeTruthy();
      openSection('network');

      press('inspector-scrubber-prev');
      press('inspector-scrubber-prev');
      expect(screen.getByText('pending')).toBeTruthy();
      expect(screen.getByText('500ms so far')).toBeTruthy();
      // The word is wider than the column of three-digit codes.
      const { width } = StyleSheet.flatten(
        screen.getByText('pending').props.style,
      );
      expect(width).toBeUndefined();
      expect(screen.queryByText('ERR')).toBeNull();
      goBack();
      expect(screen.queryByText('1 failed')).toBeNull();
      openSection('network');

      fireEvent.press(screen.getByText(/^Failed/));
      expect(screen.queryByText('pending')).toBeNull();
      expect(screen.getByText('No failed requests.')).toBeTruthy();
    });

    it('opens a pending request without a response and closes it when the cursor leaves', () => {
      arrange();
      press('inspector-scrubber-prev');
      press('inspector-scrubber-prev');
      fireEvent.press(screen.getByText('/slow'));
      expect(screen.getByText('500 ms so far')).toBeTruthy();
      expect(screen.getByText('No response yet at this moment.')).toBeTruthy();
      expect(screen.queryByText('No response body captured.')).toBeNull();

      press('inspector-scrubber-prev');
      expect(screen.queryByLabelText('Back to Network')).toBeNull();
      expect(screen.getByText('No requests before this moment.')).toBeTruthy();
    });

    it('neither lists nor marks pending a request that finishes after the pause', () => {
      arrange();
      pushRequest({
        id: 'after',
        startedAt: Date.now() - 100,
        durationMs: 50,
        status: 200,
      });
      expect(screen.queryByText('/after')).toBeNull();
      expect(screen.queryByText('pending')).toBeNull();
      expect(
        screen.getByText('Requests still pending at pause are not shown.'),
      ).toBeTruthy();
    });

    it('keeps what a GraphQL response said out of the moment before it', () => {
      const t = Date.now();
      addEvent({ type: 'lifecycle', label: 'B', timestamp: t - 2500 });
      addEvent({ type: 'lifecycle', label: 'C', timestamp: t - 500 });
      pushRequest({
        id: 'graphql',
        method: 'POST',
        startedAt: t - 3000,
        durationMs: 2000,
        status: 200,
        responseBody: { errors: [{ message: 'Not signed in' }] },
        graphql: {
          type: 'query',
          name: 'GetCart',
          count: 1,
          errors: 1,
          errorCode: 'UNAUTHENTICATED',
        },
      });
      pushRequest({ id: 'plain', startedAt: t - 2900, durationMs: 1000 });
      render(<InspectorModal visible initialTab="network" />);
      expect(screen.getByText('Not signed in')).toBeTruthy();
      press('inspector-pause-toggle');
      press('inspector-scrubber-prev');
      press('inspector-scrubber-prev');

      expect(screen.getAllByText('pending')).toHaveLength(2);
      expect(screen.queryByText('Not signed in')).toBeNull();
      // Offered while the only GraphQL request is still running, and lists it.
      fireEvent.press(screen.getByText('GraphQL'));
      expect(screen.queryByText('/plain')).toBeNull();
      fireEvent.press(screen.getByText('query GetCart'));
      expect(screen.getByText('Operation')).toBeTruthy();
      expect(screen.queryByText('Errors')).toBeNull();
      expect(screen.queryByText('UNAUTHENTICATED')).toBeNull();
      expect(screen.queryByText('Not signed in')).toBeNull();
    });

    it('keeps cURL for a paused live request', () => {
      jest.spyOn(AppInspector, 'canCopy').mockReturnValue(true);
      arrange();
      fireEvent.press(screen.getByText('/slow'));
      expect(screen.getByText('Copy as cURL')).toBeTruthy();
    });
  });

  describe('Performance', () => {
    it('shows the sample at the cursor, and "—" with a note when it is stale', () => {
      pushSample({ timestamp: Date.now() - 10_000, jsFps: 41 });
      render(<InspectorModal visible initialTab="performance" />);
      expect(screen.getAllByText('41').length).toBeGreaterThan(0);
      press('inspector-pause-toggle');
      expect(screen.queryByText('Waiting for samples…')).toBeNull();
      expect(
        screen.getByText(
          /^No performance sample at this moment\. Charts end 10\.\d s earlier\.$/,
        ),
      ).toBeTruthy();
      expect(screen.queryByText('41')).toBeNull();
    });

    it('shows a fresh sample as it was', () => {
      pushSample({ timestamp: Date.now() - 500, jsFps: 52 });
      render(<InspectorModal visible initialTab="performance" />);
      press('inspector-pause-toggle');
      expect(screen.getAllByText('52').length).toBeGreaterThan(0);
      expect(
        screen.queryByText(/No performance sample at this moment/),
      ).toBeNull();
    });

    it('says there is nothing before the cursor, not that it is waiting', () => {
      const t = Date.now();
      addEvent({ type: 'lifecycle', label: 'Early', timestamp: t - 9000 });
      pushSample({ timestamp: t - 2000 });
      render(<InspectorModal visible initialTab="performance" />);
      press('inspector-pause-toggle');
      press('inspector-scrubber-prev');
      press('inspector-scrubber-prev');
      expect(
        screen.getByText('No performance samples before this moment.'),
      ).toBeTruthy();
    });
  });

  it('says a capture that is off is off', () => {
    AppInspector.configure({ modules: { network: false, performance: false } });
    addEvent({ type: 'lifecycle', label: 'A', timestamp: Date.now() - 4000 });
    render(<InspectorModal visible initialTab="network" />);
    press('inspector-pause-toggle');
    expect(screen.getByText('Network capture is off.')).toBeTruthy();
    tab('Perf');
    expect(screen.getByText('Performance capture is off.')).toBeTruthy();
  });

  it.each(['timeline', 'network', 'interactions'] as const)(
    'returns the %s list to its top when the cursor changes its first row',
    (initialTab) => {
      const scroll = jest
        .spyOn(FlatList.prototype, 'scrollToOffset')
        .mockImplementation(() => undefined);
      const t = Date.now();
      for (const ago of [6000, 4000, 2000]) {
        addEvent({
          type: 'interaction',
          label: `tap ${ago}`,
          durationMs: 40,
          timestamp: t - ago,
        });
        pushRequest({
          id: `r${ago}`,
          startedAt: t - ago - 100,
          durationMs: 50,
          status: 200,
        });
      }
      render(<InspectorModal visible initialTab={initialTab} />);
      addEvent({ type: 'interaction', label: 'tap now', durationMs: 40 });
      press('inspector-pause-toggle');
      expect(scroll).not.toHaveBeenCalled();
      press('inspector-scrubber-prev');
      press('inspector-scrubber-prev');
      press('inspector-scrubber-prev');
      expect(scroll).toHaveBeenCalledWith({ offset: 0, animated: false });

      scroll.mockClear();
      press('inspector-pause-toggle');
      expect(scroll).not.toHaveBeenCalled();
    },
  );

  it('lists the taps up to the cursor and says so when there are none', () => {
    const t = Date.now();
    addEvent({ type: 'lifecycle', label: 'Early', timestamp: t - 9000 });
    addEvent({
      type: 'interaction',
      label: 'tap Buy',
      durationMs: 40,
      timestamp: t - 1000,
    });
    render(<InspectorModal visible initialTab="interactions" />);
    press('inspector-pause-toggle');
    expect(screen.getByText('tap Buy')).toBeTruthy();
    press('inspector-scrubber-prev');
    press('inspector-scrubber-prev');
    expect(screen.queryByText('tap Buy')).toBeNull();
    expect(screen.getByText('No taps before this moment.')).toBeTruthy();
  });

  describe('previous session saved by 0.3.x (timeline only)', () => {
    const now = Date.now();
    const event = (over: Partial<TimelineEvent>): TimelineEvent => ({
      id: 'p1',
      type: 'lifecycle',
      label: 'SavedEarly',
      timestamp: now - 20_000,
      sinceStartMs: 10_000,
      severity: 'info',
      ...over,
    });
    const open = async (
      input: Parameters<typeof seedPreviousSession>[0],
    ): Promise<void> => {
      await seedPreviousSession(input);
      jest.spyOn(AppInspector, 'canCopy').mockReturnValue(true);
      render(<InspectorModal visible initialTab="timeline" />);
      tab('Settings');
      fireEvent.press(screen.getByTestId('inspector-previous-session-row'));
    };

    it('says what was not recorded on every other tab', async () => {
      await open({ startedAt: now - 30_000, events: [event({})] });
      expect(screen.getByText('SavedEarly')).toBeTruthy();

      tab('Network');
      expect(
        screen.getByText(
          'No network requests in this saved session. Finished requests are on the Timeline screen.',
        ),
      ).toBeTruthy();
      tab('Perf');
      expect(
        screen.getByText('No performance samples in this saved session.'),
      ).toBeTruthy();
      tab('Screens');
      expect(
        screen.getByText('No screen profiles in this saved session.'),
      ).toBeTruthy();
      expect(
        screen.queryByText(
          'Totals for the whole session, not the selected moment.',
        ),
      ).toBeNull();
      tab('Startup');
      expect(
        screen.getByText('No startup timings in this saved session.'),
      ).toBeTruthy();
      expect(screen.queryByText('Startup of the previous session.')).toBeNull();
      tab('Taps');
      expect(screen.getByText('No taps before this moment.')).toBeTruthy();
    });

    it('notes where a session without a crash ends', async () => {
      await open({ startedAt: now - 30_000, events: [event({})] });
      expect(
        screen.getByText(
          /^This session ends at its last save, \d\d:\d\d\. A native crash or a kill after that is not recorded\.$/,
        ),
      ).toBeTruthy();
    });

    it('does not note a save end for a session that crashed', async () => {
      await open({
        startedAt: now - 30_000,
        events: [
          event({
            id: 'p2',
            type: 'error',
            label: 'Fatal',
            severity: 'error',
            data: { fatal: true },
          }),
        ],
      });
      expect(screen.getByText('Fatal')).toBeTruthy();
      expect(screen.queryByText(/ends at its last save/)).toBeNull();
    });

    it('keeps request details to what was saved', async () => {
      await open({
        startedAt: now - 30_000,
        events: [event({})],
        network: [
          {
            id: 'n1',
            method: 'GET',
            url: 'https://api.example.com/saved',
            status: 200,
            startedAt: now - 20_000,
            durationMs: 120,
          },
        ],
      });
      tab('Network');
      expect(
        screen.getByText(
          'Requests still pending when the session ended were not recorded.',
        ),
      ).toBeTruthy();
      fireEvent.press(screen.getByText('/saved'));
      expect(screen.getByText('GET')).toBeTruthy();
      expect(screen.queryByText('Copy as cURL')).toBeNull();
      expect(screen.queryByText('No response body captured.')).toBeNull();
      expect(
        screen.getByText('Headers and bodies are not saved with a session.'),
      ).toBeTruthy();
    });

    it('names a saved GraphQL request and counts its errors', async () => {
      await open({
        startedAt: now - 30_000,
        events: [event({})],
        network: [
          {
            id: 'g1',
            method: 'POST',
            url: 'https://api.example.com/graphql',
            status: 200,
            startedAt: now - 20_000,
            durationMs: 120,
            graphql: { type: 'mutation', name: 'Pay', count: 1, errors: 2 },
          },
        ],
      });
      tab('Network');
      fireEvent.press(screen.getByText(/^Failed/));
      fireEvent.press(screen.getByText('mutation Pay'));
      expect(screen.getByText('Errors')).toBeTruthy();
      expect(
        screen.getByText('Headers and bodies are not saved with a session.'),
      ).toBeTruthy();
    });

    it('has no events to list when only requests were saved', async () => {
      await open({
        startedAt: now - 30_000,
        events: [],
        network: [
          {
            id: 'n1',
            method: 'GET',
            url: 'https://api.example.com/saved',
            status: 200,
            startedAt: now - 20_000,
            durationMs: 120,
          },
        ],
      });
      expect(screen.getByText('No events in this saved session.')).toBeTruthy();
    });
  });

  it('never reaches the live capture while replaying', async () => {
    const now = Date.now();
    await seedPreviousSession({
      startedAt: now - 30_000,
      events: [
        {
          id: 'p1',
          type: 'error',
          label: 'SavedCrash',
          timestamp: now - 3000,
          sinceStartMs: 27_000,
          severity: 'error',
          data: { fatal: true },
        },
      ],
    });
    addEvent({
      type: 'error',
      label: 'LiveError',
      severity: 'error',
      timestamp: now - 2000,
    });
    addEvent({ type: 'lifecycle', label: 'LiveEarly', timestamp: now - 9000 });
    const timeline = AppInspector.getTimeline();
    const before = JSON.stringify(timeline.getEvents());
    render(<InspectorModal visible initialTab="timeline" />);

    const correlate = jest.spyOn(AppInspector, 'correlate');
    const begin = jest.spyOn(AppInspector, 'beginInteraction');
    const getState = jest.spyOn(AppInspector, 'getState');
    const add = jest.spyOn(timeline, 'add');
    const timelineCorrelate = jest.spyOn(timeline, 'correlate');

    press('inspector-pause-toggle');
    press('inspector-scrubber-prev');
    fireEvent.press(screen.getByText('LiveError'));
    fireEvent.press(screen.getByLabelText('Back to Timeline'));
    for (const label of [
      'Network',
      'Taps',
      'Perf',
      'Screens',
      'Startup',
    ] as const) {
      tab(label);
    }
    tab('Timeline');
    press('inspector-pause-toggle');
    tab('Settings');
    fireEvent.press(screen.getByTestId('inspector-previous-session-row'));
    press('inspector-scrubber-prev');
    fireEvent.press(screen.getByText('SavedCrash'));
    press('inspector-pause-toggle');

    expect(correlate).not.toHaveBeenCalled();
    expect(timelineCorrelate).not.toHaveBeenCalled();
    expect(begin).not.toHaveBeenCalled();
    expect(getState).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
    expect(JSON.stringify(timeline.getEvents())).toBe(before);
    jest.restoreAllMocks();
  });
});
