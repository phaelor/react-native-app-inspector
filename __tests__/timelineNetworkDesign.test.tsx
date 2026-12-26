import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppInspector, NETWORK_ENTRY_ID_KEY } from '../src/core';
import type { NetworkLogEntry, TimelineEvent } from '../src/core/types';
import { InspectorModal } from '../src/ui';
import { goBack, openSection, renderedText } from './helpers/shell';
import {
  resetController,
  seedPreviousSession,
} from './helpers/previousSession';

const setString = jest.fn();

/** A request and its timeline event, as the network module records them. */
function push(patch: Partial<NetworkLogEntry> = {}): void {
  act(() => {
    const entry: NetworkLogEntry = {
      id: 'req-1',
      method: 'POST',
      url: 'https://api.shop.dev/v2/orders',
      startedAt: Date.now(),
      durationMs: 2310,
      status: 500,
      responseHeaders: {
        'Content-Type': 'application/json',
        'Content-Length': '86',
      },
      responseBody: { error: 'payment_declined' },
      ...patch,
    };
    AppInspector.getStore().pushNetwork(entry);
    AppInspector.getTimeline().trackNetwork(
      {
        method: entry.method,
        url: entry.url,
        status: entry.status,
        durationMs: entry.durationMs ?? 0,
      },
      undefined,
      entry.id,
    );
  });
}

const openEvent = (): void =>
  fireEvent.press(screen.getByText('POST /v2/orders'));

describe('Timeline and Network screens', () => {
  beforeEach(() => {
    setString.mockClear();
    AppInspector.configure({ clipboard: { setString } });
    AppInspector.clear();
  });

  it('opens the request of an event and returns to the event', () => {
    render(<InspectorModal visible initialTab="timeline" />);
    push();
    openEvent();
    fireEvent.press(screen.getByTestId('inspector-event-open-request'));
    expect(screen.getByText('api.shop.dev')).toBeTruthy();
    expect(screen.getByText('application/json')).toBeTruthy();
    expect(screen.getByText('86 B')).toBeTruthy();
    expect(screen.getByLabelText('Back to Event')).toBeTruthy();
    goBack();
    expect(screen.getByText('What happened around it')).toBeTruthy();
  });

  it('keeps the link id out of the rows and the copied event', () => {
    render(<InspectorModal visible initialTab="timeline" />);
    push();
    openEvent();
    expect(screen.queryByText(/req-1/)).toBeNull();
    expect(screen.queryByText(/networkEntryId/i)).toBeNull();
    fireEvent.press(screen.getByText('Copy event'));
    const copied = String(setString.mock.calls[0]?.[0]);
    expect(copied).toContain('https://api.shop.dev/v2/orders');
    expect(copied).not.toContain(NETWORK_ENTRY_ID_KEY);
  });

  it('hides the link once the request is gone', () => {
    render(<InspectorModal visible initialTab="timeline" />);
    push();
    openEvent();
    act(() => AppInspector.clearNetwork());
    expect(screen.queryByTestId('inspector-event-open-request')).toBeNull();
    expect(screen.getByText('What happened around it')).toBeTruthy();
  });

  it('counts the start of a request from its start, not its end', () => {
    render(<InspectorModal visible initialTab="network" />);
    let startedAt = 0;
    act(() => {
      const mark = AppInspector.getTimeline().add({
        type: 'lifecycle',
        label: 'mark',
      });
      startedAt = mark.timestamp - mark.sinceStartMs + 65_000;
    });
    push({ startedAt, durationMs: 90_000 });
    fireEvent.press(screen.getByText('/v2/orders'));
    expect(screen.getByText('1:05 into the session')).toBeTruthy();
  });

  it('switches between response, request and headers', () => {
    render(<InspectorModal visible initialTab="network" />);
    push({
      requestHeaders: { Accept: 'application/json' },
      requestBody: { sku: 'a-1' },
    });
    fireEvent.press(screen.getByText('/v2/orders'));
    expect(renderedText()).toContain('payment_declined');
    fireEvent.press(screen.getByTestId('inspector-request-part-request'));
    expect(screen.queryByText(/payment_declined/)).toBeNull();
    fireEvent.press(screen.getByTestId('inspector-request-part-headers'));
    expect(screen.getByText('Request headers')).toBeTruthy();
    expect(screen.getByText('Response headers')).toBeTruthy();
    fireEvent.press(screen.getByText('Copy as cURL'));
    expect(setString).toHaveBeenCalledWith(
      expect.stringContaining("-H 'Accept: application/json'"),
    );
  });

  it('shows the severity counts and filters by them', () => {
    render(<InspectorModal visible initialTab="timeline" />);
    act(() => {
      AppInspector.getTimeline().trackAction('plain');
      AppInspector.getTimeline().trackError('broken');
    });
    expect(screen.getByText('2 events · 1 error')).toBeTruthy();
    fireEvent.press(screen.getByText('Errors · 1'));
    expect(screen.queryByText('plain')).toBeNull();
    expect(screen.getByText('broken')).toBeTruthy();
  });

  it('keeps the link working in a paused view after the live list is cleared', () => {
    render(<InspectorModal visible initialTab="timeline" />);
    push();
    fireEvent.press(screen.getByTestId('inspector-pause-toggle'));
    act(() => AppInspector.clearNetwork());
    openEvent();
    fireEvent.press(screen.getByTestId('inspector-event-open-request'));
    expect(screen.getByText('api.shop.dev')).toBeTruthy();
    expect(screen.getByText('application/json')).toBeTruthy();
  });
});

describe('Open request in the previous session', () => {
  afterEach(() => resetController());

  const event = (
    label: string,
    data?: Record<string, unknown>,
  ): TimelineEvent => ({
    id: label,
    type: 'network',
    label,
    timestamp: Date.now() - 5_000,
    sinceStartMs: 1_000,
    severity: 'info',
    data,
  });

  async function openPrevious(): Promise<void> {
    await seedPreviousSession({
      startedAt: Date.now() - 30_000,
      events: [
        event('GET /linked', { [NETWORK_ENTRY_ID_KEY]: 'old-1' }),
        event('GET /legacy'),
      ],
      network: [
        {
          id: 'old-1',
          method: 'GET',
          url: 'https://api.shop.dev/linked',
          startedAt: Date.now() - 6_000,
          durationMs: 100,
          status: 200,
        },
      ],
    });
    render(<InspectorModal visible />);
    openSection('settings');
    fireEvent.press(screen.getByTestId('inspector-previous-session-row'));
    openSection('timeline');
  }

  it('opens the saved request of a saved event', async () => {
    await openPrevious();
    fireEvent.press(screen.getByText('GET /linked'));
    fireEvent.press(screen.getByTestId('inspector-event-open-request'));
    expect(screen.getByText('api.shop.dev')).toBeTruthy();
    expect(
      screen.getByText('Headers and bodies are not saved with a session.'),
    ).toBeTruthy();
  });

  it('offers no link for an event saved without the id', async () => {
    await openPrevious();
    fireEvent.press(screen.getByText('GET /legacy'));
    expect(screen.getByText('What happened around it')).toBeTruthy();
    expect(screen.queryByTestId('inspector-event-open-request')).toBeNull();
  });
});
