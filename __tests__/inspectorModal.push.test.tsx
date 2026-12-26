import { act, fireEvent, render, within } from '@testing-library/react-native';
import { Modal, StyleSheet, View } from 'react-native';
import { InspectorModal } from '../src/ui';
import { AppInspector } from '../src/core';
import type { PushLogEntry } from '../src/core/types';
import { goBack } from './helpers/shell';

const NOW = Date.UTC(2026, 11, 20, 10, 0, 0);
let nextSeq = 1;

function entry(over: Partial<PushLogEntry> = {}): PushLogEntry {
  const seq = nextSeq++;
  return {
    id: `push_${seq}`,
    seq,
    timestamp: NOW,
    event: 'received',
    dataKeys: [],
    dataKeyCount: 0,
    payloadChars: 0,
    truncated: false,
    ...over,
  };
}

function report(...entries: PushLogEntry[]): void {
  act(() => {
    for (const item of entries) {
      AppInspector.getStore().pushNotification(item);
    }
  });
}

function texts(node: Parameters<typeof within>[0]): unknown[] {
  return within(node)
    .getAllByText(/./)
    .map((text) => text.props.children);
}

describe('Push tab', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    nextSeq = 1;
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('sits under Taps on the overview', () => {
    const { getByTestId } = render(<InspectorModal visible />);
    const labels = texts(getByTestId('inspector-hub'));
    const push = labels.indexOf('Push');
    expect(labels.slice(push - 1, push + 2)).toEqual([
      'Taps',
      'Push',
      'Performance',
    ]);
  });

  it('can be the first tab, explains an empty buffer and has no search', () => {
    const { getByText, queryByTestId } = render(
      <InspectorModal visible initialTab="push" />,
    );
    expect(
      getByText(
        /No notifications reported\. Call AppInspector\.trackPush from your notification handler\./,
      ),
    ).toBeTruthy();
    expect(queryByTestId('inspector-push-search')).toBeNull();
  });

  it('lists notifications newest first with event, title, app state and age', () => {
    const { getAllByTestId } = render(
      <InspectorModal visible initialTab="push" />,
    );
    report(
      entry({ timestamp: NOW - 120_000, appState: 'quit', event: 'opened' }),
      entry({ timestamp: NOW - 30_000, title: 'Order shipped' }),
    );
    expect(getAllByTestId(/^inspector-push-row-/).map(texts)).toEqual([
      ['Order shipped', 'Received', '-', '30s ago'],
      ['(no title)', 'Opened', 'Quit', '2m ago'],
    ]);
  });

  it('puts event and app state on a wrapping line under the title', () => {
    const { getByTestId, getByText } = render(
      <InspectorModal visible initialTab="push" />,
    );
    report(entry({ title: 'Order shipped', appState: 'background' }));
    const chips = within(getByTestId('inspector-push-row-push_1'))
      .UNSAFE_getAllByType(View)
      .filter(
        (view) => StyleSheet.flatten(view.props.style)?.flexWrap === 'wrap',
      );
    expect(chips.map(texts)).toContainEqual(['Received', 'Background']);
    expect(
      StyleSheet.flatten(getByText('Order shipped').props.style).flex,
    ).toBeUndefined();
  });

  it('keeps the ages current while nothing else changes', () => {
    const { getByText } = render(<InspectorModal visible initialTab="push" />);
    report(entry({ title: 'Order shipped' }));
    expect(getByText('now')).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    expect(getByText('1m ago')).toBeTruthy();
  });

  it('tells a row saved without text from a notification that had none', () => {
    const { getByTestId, getByText, queryByText } = render(
      <InspectorModal visible initialTab="push" />,
    );
    report(
      entry(),
      entry({
        payloadChars: 40,
        dataKeys: ['orderId', 'type'],
        dataKeyCount: 3,
      }),
    );
    expect(texts(getByTestId('inspector-push-row-push_1'))).toContain(
      '(no title)',
    );
    expect(texts(getByTestId('inspector-push-row-push_2'))).toContain(
      'not saved',
    );

    fireEvent.press(getByTestId('inspector-push-row-push_2'));
    expect(getByText('Title, body and data: not saved.')).toBeTruthy();
    expect(getByText('orderId, type +1 more')).toBeTruthy();

    goBack();
    fireEvent.press(getByTestId('inspector-push-row-push_1'));
    expect(queryByText(/not saved/)).toBeNull();
  });

  it('shows the redacted content of a reported notification and copies only that', () => {
    const setString = jest.fn();
    AppInspector.configure({ clipboard: { setString } });
    AppInspector.start();
    const { getByTestId, getByText, queryByText } = render(
      <InspectorModal visible initialTab="push" />,
    );
    act(() => {
      AppInspector.trackPush({
        id: 'fcm-1',
        title: 'Order shipped',
        body: 'Use Bearer abcdef0123456789abcdef to continue',
        data: { orderId: 'A-17', password: 'hunter2' },
        source: 'firebase',
        sentAt: NOW - 1000,
      });
    });
    fireEvent.press(getByTestId('inspector-push-row-push_1'));

    expect(getByText('Order shipped')).toBeTruthy();
    expect(getByText('fcm-1')).toBeTruthy();
    expect(getByText('firebase')).toBeTruthy();
    expect(getByText('Sent')).toBeTruthy();
    expect(getByText(/"orderId": "A-17"/)).toBeTruthy();
    expect(queryByText(/hunter2|abcdef0123456789/)).toBeNull();

    fireEvent.press(getByTestId('inspector-push-copy'));
    const copied = String(setString.mock.calls[0]?.[0]);
    expect(copied).toContain('Order shipped');
    expect(copied).not.toMatch(/hunter2|abcdef0123456789/);
    AppInspector.stop();
  });

  it('keeps the detail while others arrive, and system back leaves it first', () => {
    const onClose = jest.fn();
    const { getByTestId, getByText, queryByText, UNSAFE_getByType } = render(
      <InspectorModal visible initialTab="push" onClose={onClose} />,
    );
    report(entry({ title: 'first' }));
    fireEvent.press(getByTestId('inspector-push-row-push_1'));
    report(entry({ title: 'arrived later' }));
    expect(getByText('first')).toBeTruthy();
    expect(queryByText('arrived later')).toBeNull();

    act(() => UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).not.toHaveBeenCalled();
    expect(getByText('arrived later')).toBeTruthy();

    // The section, then the overview beneath it.
    act(() => UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).not.toHaveBeenCalled();
    act(() => UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says when the open notification was pushed out of the buffer', () => {
    AppInspector.configure({ maxEntries: 2 });
    const { getByTestId, getByText } = render(
      <InspectorModal visible initialTab="push" />,
    );
    report(entry({ title: 'a' }));
    fireEvent.press(getByTestId('inspector-push-row-push_1'));
    report(entry({ title: 'b' }), entry({ title: 'c' }));
    expect(getByText('Entry rolled out of the buffer.')).toBeTruthy();
  });

  it('holds the list while scrolled away and offers a jump to the newest', () => {
    const { getByTestId, getByText, queryByText } = render(
      <InspectorModal visible initialTab="push" />,
    );
    report(entry({ title: 'older' }));
    fireEvent.scroll(getByTestId('inspector-push-list'), {
      nativeEvent: {
        contentOffset: { x: 0, y: 300 },
        contentSize: { width: 300, height: 3000 },
        layoutMeasurement: { width: 300, height: 600 },
      },
    });
    report(entry({ title: 'fresh' }));
    expect(queryByText('fresh')).toBeNull();

    fireEvent.press(getByTestId('inspector-push-new'));
    expect(getByText('fresh')).toBeTruthy();
  });
});
