import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppInspector } from '../src/core';
import type { SocketLogEntry } from '../src/core/types';
import { exportSession } from '../src/export';
import { InspectorModal } from '../src/ui';
import {
  resetController,
  seedPreviousSession,
} from './helpers/previousSession';
import { openSection } from './helpers/shell';

const now = Date.now();

function socket(
  over: Partial<SocketLogEntry> & { id: string },
): SocketLogEntry {
  return {
    seq: 1,
    url: `wss://api.example.com/${over.id}`,
    state: 'open',
    firstSeenAt: now - 4000,
    openedAt: now - 4000,
    sentCount: 1,
    receivedCount: 0,
    sentBytes: 4,
    receivedBytes: 0,
    dropped: 0,
    frames: [],
    ...over,
  };
}

const press = (testID: string): void => {
  fireEvent.press(screen.getByTestId(testID));
};
const openSockets = (): void => {
  openSection('network');
  fireEvent.press(screen.getByText(/^Sockets/));
};

afterEach(() => {
  jest.restoreAllMocks();
  resetController();
});

describe('Sockets as of the cursor', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
    act(() => {
      [5000, 3000, 1000].forEach((ago) =>
        AppInspector.getTimeline().add({
          type: 'lifecycle',
          label: `e${ago}`,
          timestamp: now - ago,
        }),
      );
      AppInspector.getStore().setSockets([
        socket({ id: 'first', state: 'closed', closedAt: now - 2000 }),
        socket({
          id: 'second',
          seq: 2,
          firstSeenAt: now - 1500,
          openedAt: now - 1500,
        }),
      ]);
    });
    render(<InspectorModal visible />);
    openSockets();
    press('inspector-pause-toggle');
  });

  it('shows the connections and their state at the cursor', () => {
    expect(screen.getByText('Counts are totals up to the pause.')).toBeTruthy();
    expect(screen.getByText(/second/)).toBeTruthy();
    press('inspector-scrubber-prev');
    press('inspector-scrubber-prev');
    expect(screen.getByText(/first/)).toBeTruthy();
    expect(screen.queryByText(/second/)).toBeNull();
    press('inspector-scrubber-prev');
    expect(
      screen.getByText('No WebSocket connections before this moment.'),
    ).toBeTruthy();
  });

  it('lets go of frozen frames when the cursor moves', () => {
    act(() => {
      AppInspector.getStore().setSockets([
        socket({
          id: 'third',
          firstSeenAt: now - 4500,
          openedAt: now - 4500,
          frames: [3500, 2000, 700].map((ago, index) => ({
            seq: index + 1,
            direction: 'in' as const,
            kind: 'text' as const,
            bytes: 6,
            preview: `frame${index + 1}`,
            timestamp: now - ago,
          })),
        }),
      ]);
    });
    press('inspector-pause-toggle');
    fireEvent.press(screen.getByText(/third/));
    fireEvent.press(screen.getByText('frame3'));
    press('inspector-pause-toggle');
    // A pause alone keeps the frozen list.
    expect(screen.getAllByText('frame3')).not.toHaveLength(0);
    press('inspector-scrubber-prev');
    press('inspector-scrubber-prev');
    expect(screen.queryByText('frame3')).toBeNull();
    expect(screen.queryByText('frame2')).toBeNull();
    expect(screen.getByText('frame1')).toBeTruthy();
    expect(screen.queryByTestId('inspector-sockets-frames-new')).toBeNull();
  });

  it('closes a detail when the cursor moves before its connection', () => {
    fireEvent.press(screen.getByText(/second/));
    expect(screen.getByTestId('inspector-sockets-summary')).toBeTruthy();
    press('inspector-scrubber-prev');
    press('inspector-scrubber-prev');
    expect(screen.queryByTestId('inspector-sockets-summary')).toBeNull();
  });
});

describe('Sockets that are not recorded', () => {
  it('says so while paused, without the note on counts', () => {
    AppInspector.configure({ modules: { network: false } });
    AppInspector.clear();
    render(<InspectorModal visible />);
    openSockets();
    press('inspector-pause-toggle');
    expect(screen.getByText(/^Network capture is off/)).toBeTruthy();
    expect(screen.queryByText('Counts are totals up to the pause.')).toBeNull();
    AppInspector.configure({ modules: { network: true } });
  });

  it('says so when WebSocket cannot be observed', () => {
    AppInspector.configure();
    jest.spyOn(AppInspector, 'socketCaptureUnavailable').mockReturnValue(true);
    render(<InspectorModal visible />);
    openSockets();
    expect(screen.getByText(/^WebSocket traffic is not recorded/)).toBeTruthy();
  });
});

describe('Sockets of a saved session', () => {
  const NOTE = 'Frames are not saved. Counts are totals for the whole session.';
  const open = async (sockets?: SocketLogEntry[]): Promise<void> => {
    await seedPreviousSession({
      startedAt: now - 10_000,
      events: [
        {
          id: 'e1',
          type: 'lifecycle',
          label: 'Saved',
          timestamp: now - 9000,
          sinceStartMs: 1000,
          severity: 'info',
        },
      ],
      sockets,
    });
    render(<InspectorModal visible />);
    openSection('settings');
    press('inspector-previous-session-row');
    openSockets();
  };

  it('lists them, says frames were not saved, and exports them', async () => {
    await open([socket({ id: 'saved' })]);
    expect(screen.getByText(NOTE)).toBeTruthy();
    fireEvent.press(screen.getByText(/saved$/));
    expect(
      screen.getByText('Frames are not saved with a session.'),
    ).toBeTruthy();
    const session = AppInspector.getPreviousParsedSession();
    expect(
      JSON.parse(session ? exportSession(session) : '{}').sockets,
    ).toHaveLength(1);
  });

  it('tells an empty list from one that was not saved', async () => {
    await open([]);
    expect(
      screen.getByText('No WebSocket connections in this saved session.'),
    ).toBeTruthy();
    screen.unmount();
    resetController();
    await open();
    expect(
      screen.getByText(
        'WebSocket connections were not saved with this session.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});
