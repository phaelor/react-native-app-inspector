import { act, fireEvent, render, within } from '@testing-library/react-native';
import { Modal } from 'react-native';
import { InspectorModal } from '../src/ui';
import { AppInspector } from '../src/core';
import { makeSocketClass, type FakeSocketClass } from './support/fakeSocket';

const URL = 'wss://ws.example.com/live';

let Socket: FakeSocketClass;

function connect(url = URL) {
  const socket = new Socket(url);
  act(() => {
    socket.open();
  });
  return socket;
}

/** Runs what a socket does, then the publisher's tick. */
function traffic(run: () => void): void {
  act(() => {
    run();
    jest.advanceTimersByTime(250);
  });
}

function scroll(list: Parameters<typeof fireEvent.scroll>[0], y: number) {
  fireEvent.scroll(list, {
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 300, height: 3000 },
      layoutMeasurement: { width: 300, height: 600 },
    },
  });
}

const firstSocketId = (): string =>
  AppInspector.getSnapshot().sockets?.[0]?.id ?? '';

function open() {
  const view = render(<InspectorModal visible initialTab="network" />);
  fireEvent.press(view.getByTestId('inspector-network-segment-sockets'));
  return view;
}

describe('Network tab sockets', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    Socket = makeSocketClass();
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
    AppInspector.setSocketEnvironment({
      getWebSocket: () => Socket,
      getDevContext: () => ({ scriptUrl: undefined }),
    });
    AppInspector.start();
  });

  afterEach(() => {
    // Stopping publishes what is pending into the still mounted modal.
    act(() => {
      AppInspector.stop();
    });
    AppInspector.setSocketEnvironment(null);
    AppInspector.configure();
    jest.useRealTimers();
  });

  it('switches between requests and sockets, each with its own search', () => {
    const view = render(<InspectorModal visible initialTab="network" />);
    expect(view.getByText(/No requests captured yet/)).toBeTruthy();
    fireEvent.changeText(view.getByTestId('inspector-network-search'), 'abc');

    fireEvent.press(view.getByTestId('inspector-network-segment-sockets'));
    expect(view.getByText('No WebSocket connections yet.')).toBeTruthy();
    const search = view.getByTestId('inspector-sockets-search');
    expect(search.props.placeholder).toBe('Search sockets…');
    expect(search.props.value).toBe('');
    fireEvent.changeText(search, 'xyz');

    fireEvent.press(view.getByTestId('inspector-network-segment-requests'));
    expect(view.getByTestId('inspector-network-search').props.value).toBe('');
    expect(view.getByText(/No requests captured yet/)).toBeTruthy();
  });

  it('lists connections with state and counters, filtered by URL', () => {
    const view = open();
    const first = connect();
    traffic(() => {
      first.send('one');
      first.send('two');
      first.receive('three');
    });
    const second = new Socket('wss://other.example.com/feed');
    act(() => {
      second.fail('refused');
    });

    const [a, b] = AppInspector.getSnapshot().sockets ?? [];
    const rowA = view.getByTestId(`inspector-sockets-row-${a?.id}`);
    expect(within(rowA).getByText('Open')).toBeTruthy();
    expect(within(rowA).getByText('/live')).toBeTruthy();
    expect(within(rowA).getByText('ws.example.com')).toBeTruthy();
    expect(within(rowA).getByText('2 sent / 1 received')).toBeTruthy();
    const rowB = view.getByTestId(`inspector-sockets-row-${b?.id}`);
    expect(within(rowB).getByText('Error')).toBeTruthy();

    fireEvent.changeText(
      view.getByTestId('inspector-sockets-search'),
      'OTHER.example',
    );
    expect(view.queryByText('ws.example.com')).toBeNull();
    expect(view.getByText('other.example.com')).toBeTruthy();
    fireEvent.changeText(view.getByTestId('inspector-sockets-search'), 'zzz');
    expect(view.getByText('No sockets match this search.')).toBeTruthy();
  });

  it('shows frames newest first and keeps the detail open while more arrive', () => {
    const view = open();
    const socket = connect();
    traffic(() => {
      socket.send('{"type":"connection_init","token":"SENT_TOKEN"}');
      socket.receive('{"n":1}');
      socket.receive('{"type":"ack"}');
      socket.send(new ArrayBuffer(12));
    });
    fireEvent.press(
      view.getByTestId(`inspector-sockets-row-${firstSocketId()}`),
    );

    expect(view.queryByTestId('inspector-network-segment-sockets')).toBeNull();
    expect(view.queryByTestId('inspector-sockets-search')).toBeNull();
    expect(view.getByText(URL)).toBeTruthy();
    expect(view.getByText('binary 12 bytes')).toBeTruthy();
    expect(
      view.getByText(/^auth frame, \d+ bytes · connection_init$/),
    ).toBeTruthy();
    const order = view
      .getAllByTestId(/^inspector-sockets-frame-\d+$/)
      .map((row) => row.props.testID);
    expect(order).toEqual([
      'inspector-sockets-frame-4',
      'inspector-sockets-frame-3',
      'inspector-sockets-frame-2',
      'inspector-sockets-frame-1',
    ]);
    expect(
      within(view.getByTestId('inspector-sockets-frame-4')).getByText('↑ Sent'),
    ).toBeTruthy();
    expect(
      within(view.getByTestId('inspector-sockets-frame-3')).getByText(
        '↓ Received',
      ),
    ).toBeTruthy();

    traffic(() => socket.receive('later'));
    expect(view.getByText('later')).toBeTruthy();
    expect(view.getByText(URL)).toBeTruthy();
    expect(view.queryByText(/SENT_TOKEN/)).toBeNull();
  });

  it('opens a text frame in full on tap, but not one without text', () => {
    const view = open();
    const socket = connect();
    traffic(() => {
      socket.receive('first');
      socket.receive('a long line');
      socket.send(new ArrayBuffer(3));
    });
    fireEvent.press(
      view.getByTestId(`inspector-sockets-row-${firstSocketId()}`),
    );

    expect(view.queryByText('11 bytes')).toBeNull();
    fireEvent.press(view.getByTestId('inspector-sockets-frame-2'));
    expect(view.getAllByText('a long line')).toHaveLength(2);
    expect(view.getByText('11 bytes')).toBeTruthy();
    fireEvent.press(view.getByTestId('inspector-sockets-frame-2'));
    expect(view.getAllByText('a long line')).toHaveLength(1);

    for (const seq of [1, 3]) {
      expect(
        view.getByTestId(`inspector-sockets-frame-${seq}`).props
          .accessibilityState?.disabled,
      ).toBe(true);
    }
  });

  it('marks where frames were not kept', () => {
    const view = open();
    const socket = connect();
    traffic(() => {
      for (let i = 1; i <= 100; i++) {
        socket.receive(`m${i}`);
      }
    });
    fireEvent.press(
      view.getByTestId(`inspector-sockets-row-${firstSocketId()}`),
    );
    // 20 first frames and the 64 that waited for the tick: 16 are gone.
    expect(view.getByText(/Not kept: 16\./)).toBeTruthy();
    const list = view.getByTestId('inspector-sockets-frames');
    const data: Array<{ seq: number }> = list.props.data;
    expect(data).toHaveLength(84);
    const newestGap = data.findIndex((frame) => frame.seq === 37);
    // The row is past what the list renders at first, so it is rendered alone.
    const row = list.props.renderItem({
      item: data[newestGap],
      index: newestGap,
    });
    expect(render(row).getByText('16 frames not kept')).toBeTruthy();
  });

  it('holds the frame list while the user reads older frames', () => {
    const view = open();
    const socket = connect();
    traffic(() => socket.receive('old'));
    fireEvent.press(
      view.getByTestId(`inspector-sockets-row-${firstSocketId()}`),
    );
    const list = () => view.getByTestId('inspector-sockets-frames');

    scroll(list(), 400);
    traffic(() => {
      socket.receive('new one');
      socket.receive('new two');
    });
    expect(view.queryByText('new one')).toBeNull();
    fireEvent.press(view.getByTestId('inspector-sockets-frames-new'));
    expect(view.getByText('new one')).toBeTruthy();
    expect(view.getByText('new two')).toBeTruthy();
  });

  it('keeps an opened frame in place at the top until it is closed', () => {
    const view = open();
    const socket = connect();
    // The first frame of a direction is never shown, so it cannot be opened.
    traffic(() => {
      socket.receive('covered');
      socket.receive('reading');
    });
    fireEvent.press(
      view.getByTestId(`inspector-sockets-row-${firstSocketId()}`),
    );
    const list = () => view.getByTestId('inspector-sockets-frames');
    const toggle = () =>
      fireEvent.press(view.getByTestId('inspector-sockets-frame-2'));

    toggle();
    traffic(() => socket.receive('newer'));
    scroll(list(), 10);
    expect(view.queryByText('newer')).toBeNull();
    expect(view.getByTestId('inspector-sockets-frames-new')).toBeTruthy();
    toggle();
    expect(view.getByText('newer')).toBeTruthy();

    // Once scrolled away, returning to the top releases as usual.
    toggle();
    scroll(list(), 400);
    traffic(() => socket.receive('newest'));
    scroll(list(), 0);
    expect(view.getByText('newest')).toBeTruthy();
  });

  it('does not hold an empty list or one scrolled only over its header', () => {
    const view = open();
    const socket = connect();
    fireEvent.press(
      view.getByTestId(`inspector-sockets-row-${firstSocketId()}`),
    );
    const list = () => view.getByTestId('inspector-sockets-frames');
    scroll(list(), 400);
    traffic(() => socket.receive('covered'));
    expect(view.getByText(/^auth frame/)).toBeTruthy();

    fireEvent(view.getByTestId('inspector-sockets-summary'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 300 } },
    });
    scroll(list(), 340);
    traffic(() => socket.receive('second'));
    expect(view.getByText('second')).toBeTruthy();
    scroll(list(), 360);
    traffic(() => socket.receive('third'));
    expect(view.queryByText('third')).toBeNull();
  });

  it('holds new connections while scrolled, with live counters on the rest', () => {
    const view = open();
    const socket = connect();
    scroll(view.getByTestId('inspector-sockets-list'), 400);
    connect('wss://other.example.com/feed');
    traffic(() => socket.send('x'));

    expect(view.queryByText('other.example.com')).toBeNull();
    expect(view.getByText('1 sent / 0 received')).toBeTruthy();
    fireEvent.press(view.getByTestId('inspector-sockets-new'));
    expect(view.getByText('other.example.com')).toBeTruthy();
  });

  it('leaves the detail on Android back before closing the modal', () => {
    const onClose = jest.fn();
    const view = render(
      <InspectorModal visible initialTab="network" onClose={onClose} />,
    );
    fireEvent.press(view.getByTestId('inspector-network-segment-sockets'));
    connect();
    fireEvent.press(
      view.getByTestId(`inspector-sockets-row-${firstSocketId()}`),
    );
    const back = () =>
      act(() => {
        view.UNSAFE_getByType(Modal).props.onRequestClose();
      });

    back();
    expect(onClose).not.toHaveBeenCalled();
    expect(view.getByTestId('inspector-sockets-list')).toBeTruthy();
    // The section, then the overview beneath it.
    back();
    expect(onClose).not.toHaveBeenCalled();
    back();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says so when the open connection leaves the buffer', () => {
    const view = open();
    const socket = connect();
    act(() => socket.finish(1000));
    fireEvent.press(
      view.getByTestId(`inspector-sockets-row-${firstSocketId()}`),
    );
    expect(view.getByText('1000')).toBeTruthy();

    act(() => {
      for (let i = 0; i < 50; i++) {
        new Socket(`${URL}/${i}`).open();
      }
    });
    expect(view.getByText('Entry rolled out of the buffer.')).toBeTruthy();
    fireEvent.press(view.getByTestId('inspector-sockets-back'));
    expect(view.getByTestId('inspector-sockets-list')).toBeTruthy();
  });

  it('says so when network capture is off', () => {
    AppInspector.configure({ modules: { network: false } });
    const view = open();
    expect(view.getByText(/Network capture is off/)).toBeTruthy();
  });

  it('notes in Settings that the WebSocket cannot be observed', () => {
    const view = render(<InspectorModal visible initialTab="settings" />);
    expect(view.queryByText(/WebSocket traffic is not recorded/)).toBeNull();
    view.unmount();

    AppInspector.stop();
    AppInspector.setSocketEnvironment({
      getWebSocket: () => function NotASocket() {},
      getDevContext: () => ({ scriptUrl: undefined }),
    });
    AppInspector.start();
    const blind = render(<InspectorModal visible initialTab="settings" />);
    expect(blind.getByText(/WebSocket traffic is not recorded/)).toBeTruthy();
  });
});
