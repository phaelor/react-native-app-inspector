import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Modal } from 'react-native';
import { AppInspector } from '../src/core';
import { asyncStorageAdapter } from '../src/modules/storage';
import { InspectorModal } from '../src/ui';
import { goBack, renderedText } from './helpers/shell';

const press = (id: string): void => fireEvent.press(screen.getByTestId(id));

function systemBack(): void {
  act(() => {
    screen.UNSAFE_getByType(Modal).props.onRequestClose();
  });
}

const at = (text: string): number => renderedText().indexOf(text);

function pushRequest(): void {
  act(() => {
    AppInspector.getStore().pushNetwork({
      id: 'req-1',
      method: 'GET',
      url: 'https://api.shop.dev/orders',
      startedAt: Date.now(),
      status: 200,
      durationMs: 40,
    });
    AppInspector.getTimeline().trackNetwork(
      {
        method: 'GET',
        url: 'https://api.shop.dev/orders',
        status: 200,
        durationMs: 40,
      },
      undefined,
      'req-1',
    );
  });
}

function storage(patch: { setItem?: () => Promise<void> } = {}) {
  const map = new Map([['token', 'abc']]);
  AppInspector.configure({
    storages: [
      asyncStorageAdapter({
        getAllKeys: () => Promise.resolve([...map.keys()]),
        getItem: (key) => Promise.resolve(map.get(key) ?? null),
        setItem: (key, value) => {
          map.set(key, value);
          return Promise.resolve();
        },
        removeItem: () => Promise.reject(new Error('locked')),
        clear: () => {
          map.clear();
          return Promise.resolve();
        },
        ...patch,
      }),
    ],
  });
  return map;
}

describe('redesign integration', () => {
  beforeEach(() => {
    AppInspector.configure({ storages: [] });
    AppInspector.clear();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('walks back from an opened request to the searched timeline and closes', () => {
    const onClose = jest.fn();
    render(<InspectorModal visible initialTab="timeline" onClose={onClose} />);
    pushRequest();
    fireEvent.changeText(
      screen.getByTestId('inspector-timeline-search'),
      'orders',
    );
    fireEvent.press(screen.getByText('GET /orders'));
    press('inspector-event-open-request');
    expect(screen.getByLabelText('Back to Event')).toBeTruthy();
    systemBack();
    expect(screen.getByTestId('inspector-event-open-request')).toBeTruthy();
    systemBack();
    expect(screen.getByTestId('inspector-timeline-search').props.value).toBe(
      'orders',
    );
    systemBack();
    expect(screen.getByTestId('inspector-hub-timeline')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    systemBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('draws the replay note once, under the title a section draws itself', () => {
    render(<InspectorModal visible initialTab="network" />);
    press('inspector-pause-toggle');
    expect(screen.getAllByTestId('inspector-replay-note')).toHaveLength(1);
    expect(at('"Network"')).toBeGreaterThan(-1);
    expect(at('inspector-replay-note')).toBeGreaterThan(at('"Network"'));
  });

  it('clears logs and sockets from their own headers', () => {
    const logs = jest.spyOn(AppInspector, 'clearLogs');
    const sockets = jest.spyOn(AppInspector, 'clearSockets');
    const network = jest.spyOn(AppInspector, 'clearNetwork');
    const logsScreen = render(<InspectorModal visible initialTab="logs" />);
    fireEvent.press(screen.getByLabelText('Clear logs'));
    expect(logs).toHaveBeenCalledTimes(1);
    logsScreen.unmount();

    render(<InspectorModal visible initialTab="network" />);
    press('inspector-network-segment-sockets');
    fireEvent.press(screen.getByLabelText('Clear sockets'));
    expect(sockets).toHaveBeenCalledTimes(1);
    expect(network).not.toHaveBeenCalled();
  });

  it('clears a store from the nav bar, after a confirmation', async () => {
    const map = storage();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<InspectorModal visible initialTab="storage" />);
    await screen.findByText('token');
    expect(screen.getAllByText('Clear all')).toHaveLength(1);
    press('inspector-storage-clear');
    expect(map.size).toBe(1);
    await act(async () => {
      alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
    });
    expect(map.size).toBe(0);
    expect(screen.queryByTestId('inspector-storage-clear')).toBeNull();
  });

  it('keeps the draft and says so when a value cannot be saved', async () => {
    storage({ setItem: () => Promise.reject(new Error('full')) });
    render(<InspectorModal visible initialTab="storage" />);
    fireEvent.press(await screen.findByText('token'));
    fireEvent.press(await screen.findByText('Edit'));
    fireEvent.changeText(
      screen.getByLabelText('Storage value editor'),
      'changed',
    );
    await act(async () => fireEvent.press(screen.getByText('Save')));
    expect(screen.getByText('Could not save the value.')).toBeTruthy();
    expect(screen.getByDisplayValue('changed')).toBeTruthy();
  });

  it('keeps the key open and says so when it cannot be deleted', async () => {
    storage();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<InspectorModal visible initialTab="storage" />);
    fireEvent.press(await screen.findByText('token'));
    fireEvent.press(await screen.findByText('Delete key'));
    await act(async () => {
      alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
    });
    expect(screen.getByText('Could not delete the key.')).toBeTruthy();
    expect(screen.getByText('Delete key')).toBeTruthy();
  });

  it('stops the age ticker of a push list covered by a detail', () => {
    jest.useFakeTimers();
    act(() => {
      AppInspector.getStore().pushNotification({
        id: 'p1',
        event: 'received',
        title: 'Order',
        timestamp: Date.now(),
        seq: 1,
        dataKeys: [],
        dataKeyCount: 0,
        payloadChars: 5,
        truncated: false,
      });
    });
    render(<InspectorModal visible initialTab="push" />);
    act(() => jest.advanceTimersByTime(1000));
    const start = jest.spyOn(global, 'setInterval');
    const stop = jest.spyOn(global, 'clearInterval');
    fireEvent.press(screen.getByText('Order'));
    expect(stop).toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    goBack();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('goes on following new log lines after a detail', () => {
    jest.useFakeTimers();
    let seq = 0;
    const log = (text: string): void =>
      act(() => {
        AppInspector.getStore().pushLogs([
          {
            id: text,
            seq: (seq += 1),
            level: 'log',
            message: text,
            timestamp: Date.now(),
          },
        ]);
        jest.advanceTimersByTime(1000);
      });
    render(<InspectorModal visible initialTab="logs" />);
    log('first line');
    fireEvent.press(screen.getByText('first line'));
    log('second line');
    goBack();
    expect(screen.getByText('second line')).toBeTruthy();
    log('third line');
    expect(screen.getByText('third line')).toBeTruthy();
  });
});
