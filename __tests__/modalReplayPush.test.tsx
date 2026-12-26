import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppInspector } from '../src/core';
import { exportSession } from '../src/export';
import type { PushLogEntry } from '../src/core/types';
import { InspectorModal } from '../src/ui';
import {
  resetController,
  seedPreviousSession,
} from './helpers/previousSession';

function entry(over: Partial<PushLogEntry> & { id: string }): PushLogEntry {
  return {
    seq: 0,
    timestamp: Date.now(),
    event: 'received',
    dataKeys: [],
    dataKeyCount: 0,
    payloadChars: 5,
    truncated: false,
    ...over,
  };
}

function add(over: Partial<PushLogEntry> & { id: string }): void {
  act(() => {
    AppInspector.getStore().pushNotification(entry(over));
  });
}

function addEvent(label: string, timestamp: number): void {
  act(() => {
    AppInspector.getTimeline().add({ type: 'lifecycle', label, timestamp });
  });
}

const press = (testID: string): void => {
  fireEvent.press(screen.getByTestId(testID));
};

afterEach(() => {
  jest.restoreAllMocks();
  resetController();
});

describe('Push tab as of the cursor', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  const arrange = (): void => {
    const t = Date.now();
    addEvent('A', t - 5000);
    addEvent('B', t - 3000);
    addEvent('C', t - 1000);
    add({ id: 'p1', title: 'First', timestamp: t - 4000 });
    add({ id: 'p2', title: 'Second', timestamp: t - 2000 });
    render(<InspectorModal visible initialTab="push" />);
  };

  it('shows only what had come by the cursor, with clock times', () => {
    arrange();
    expect(screen.getAllByText('now')).toHaveLength(2);
    press('inspector-pause-toggle');
    expect(screen.getByText('Second')).toBeTruthy();
    expect(screen.queryByText(/ago$|^now$/)).toBeNull();

    press('inspector-scrubber-prev');
    press('inspector-scrubber-prev');
    expect(screen.getByText('First')).toBeTruthy();
    expect(screen.queryByText('Second')).toBeNull();

    press('inspector-scrubber-prev');
    expect(
      screen.getByText('No notifications before this moment.'),
    ).toBeTruthy();
  });

  it('closes a detail when the cursor moves before it', () => {
    arrange();
    press('inspector-pause-toggle');
    fireEvent.press(screen.getByText('Second'));
    expect(screen.getByText('‹ Back to notifications')).toBeTruthy();
    press('inspector-scrubber-prev');
    press('inspector-scrubber-prev');
    expect(screen.queryByText('‹ Back to notifications')).toBeNull();
    expect(screen.getByText('First')).toBeTruthy();
  });

  it('says the pause came before any notification', () => {
    addEvent('A', Date.now() - 3000);
    render(<InspectorModal visible initialTab="push" />);
    press('inspector-pause-toggle');
    expect(screen.getByText('No notifications before the pause.')).toBeTruthy();
  });
});

describe('Push tab over a saved session', () => {
  const now = Date.now();
  const event = {
    id: 'e1',
    type: 'lifecycle' as const,
    label: 'SavedEarly',
    timestamp: now - 9000,
    sinceStartMs: 1000,
    severity: 'info' as const,
  };
  const NOTE = 'Notifications are saved without title, body and data.';
  const open = async (pushes?: PushLogEntry[]): Promise<void> => {
    await seedPreviousSession({
      startedAt: now - 10_000,
      events: [event],
      pushes,
    });
    add({ id: 'live', title: 'LivePush' });
    render(<InspectorModal visible />);
    fireEvent.press(screen.getByText('Settings'));
    press('inspector-previous-session-row');
    fireEvent.press(screen.getByText('Push'));
  };

  it('lists the saved notifications without their text', async () => {
    await open([
      entry({
        id: 's1',
        title: 'SecretTitle',
        body: 'SecretBody',
        event: 'opened',
        timestamp: now - 8000,
      }),
    ]);
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(screen.getByText('Opened')).toBeTruthy();
    expect(screen.queryByText(/ago$|^now$/)).toBeNull();
    expect(screen.queryByText('LivePush')).toBeNull();

    fireEvent.press(screen.getByTestId('inspector-push-row-s1'));
    expect(screen.getByText('Title, body and data: not saved.')).toBeTruthy();
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/Secret(Title|Body)/);

    const session = AppInspector.getPreviousParsedSession();
    const shared = session ? exportSession(session) : '';
    expect(JSON.parse(shared).pushes).toHaveLength(1);
    expect(shared).not.toMatch(/Secret(Title|Body)/);
  });

  it('tells an empty list from one that was not saved', async () => {
    await open([]);
    expect(
      screen.getByText('No notifications in this saved session.'),
    ).toBeTruthy();
    screen.unmount();
    resetController();

    await open();
    expect(
      screen.getByText('Notifications were not saved with this session.'),
    ).toBeTruthy();
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});
