import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  Dimensions,
  FlatList,
  Keyboard,
  Modal,
  StatusBar,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { AppInspector, NETWORK_ENTRY_ID_KEY } from '../src/core';
import { plural } from '../src/core/plural';
import type { NetworkLogEntry, TimelineEvent } from '../src/core/types';
import { asyncStorageAdapter } from '../src/modules/storage';
import { InspectorModal } from '../src/ui';
import { setAppearance } from '../src/ui/appearance';
import { RequestDetail } from '../src/ui/panel/RequestDetail';
import { LargeTitle } from '../src/ui/panel/LargeTitle';
import { NavBar } from '../src/ui/panel/NavBar';
import { RequestRow } from '../src/ui/panel/RequestRow';
import { StorageDetail } from '../src/ui/panel/StorageDetail';
import { StorageTab } from '../src/ui/panel/StorageTab';
import { frameSummary } from '../src/ui/panel/socketFormat';
import { TimelineEventDetail } from '../src/ui/panel/TimelineEventDetail';
import { Toggle } from '../src/ui/panel/Toggle';

const entry: NetworkLogEntry = {
  id: 'req-1',
  method: 'POST',
  url: 'https://api.shop.dev/graphql',
  startedAt: 0,
  durationMs: 40,
  status: 200,
  graphql: {
    name: 'AddToCart',
    type: 'mutation',
    count: 1,
    errors: 1,
  },
  responseBody: { errors: [{ message: 'Cart is locked' }] },
};

const event = (patch: Partial<TimelineEvent>): TimelineEvent => ({
  id: 'e',
  type: 'network',
  label: 'mutation AddToCart',
  severity: 'info',
  timestamp: 10_000,
  sinceStartMs: 1_000,
  ...patch,
});

beforeEach(() => {
  AppInspector.configure();
  AppInspector.clear();
});

afterEach(() => {
  act(() => setAppearance('system'));
});

describe('panel chrome', () => {
  it('presents full screen, so a dialog the app opens meanwhile waits', () => {
    // Over an `overFullScreen` panel iOS drops the app's own Modal for good.
    render(<InspectorModal visible />);
    expect(
      screen.UNSAFE_getByType(Modal).props.presentationStyle,
    ).toBeUndefined();
  });

  it('never sets the status bar style, which belongs to the app', () => {
    render(<InspectorModal visible />);
    act(() => setAppearance('dark'));
    expect(screen.UNSAFE_queryByType(StatusBar)).toBeNull();
  });

  it('centres a switch in its row', () => {
    render(<Toggle value accessibilityLabel="x" onValueChange={jest.fn()} />);
    const style = StyleSheet.flatten(
      screen.UNSAFE_getByType(Switch).props.style,
    );
    expect(style.alignSelf).toBe('center');
  });
});

describe('request rows and details', () => {
  it('cuts a long path at its end, keeping the part that differs', () => {
    const path = '/product-images/furniture/bed/thumbnail.webp';
    render(
      <RequestRow
        entry={{ ...entry, graphql: undefined, url: `https://cdn.dev${path}` }}
        onSelect={jest.fn()}
      />,
    );
    expect(screen.getByText(path).props.ellipsizeMode).toBeUndefined();
  });

  it('copies the URL of a saved request, which has no cURL', () => {
    const setString = jest.fn();
    AppInspector.configure({ clipboard: { setString } });
    render(<RequestDetail entry={entry} events={[]} saved />);
    fireEvent.press(screen.getByText('Copy URL'));
    expect(setString).toHaveBeenCalledWith(entry.url);
  });
});

describe('event detail', () => {
  it('says why a GraphQL request with status 200 failed', () => {
    const failed = event({
      severity: 'error',
      data: { status: 200, [NETWORK_ENTRY_ID_KEY]: entry.id },
    });
    render(
      <TimelineEventDetail
        event={failed}
        events={[failed]}
        network={[entry]}
      />,
    );
    expect(screen.getByText('Cart is locked')).toBeTruthy();
    const status = StyleSheet.flatten(screen.getByText('200').props.style);
    const reason = StyleSheet.flatten(
      screen.getByText('Cart is locked').props.style,
    );
    expect(status.color).toBe(reason.color);
  });

  it('lists the slowest causes, one per line, and counts the rest', () => {
    const causes = [100, 500, 300, 200, 11].map((durationMs, i) =>
      event({
        id: `c${i}`,
        label: `GET /${durationMs}`,
        durationMs,
        timestamp: 9_000 + i,
      }),
    );
    const target = event({ type: 'fps', severity: 'warn' });
    render(
      <TimelineEventDetail
        event={target}
        events={[...causes, target]}
        network={[]}
      />,
    );
    expect(
      screen.getByText(
        'Possible causes:\nGET /500 (500 ms)\nGET /300 (300 ms)\nGET /200 (200 ms)\nand 2 more',
      ),
    ).toBeTruthy();
  });

  it('names a failed request before slower renders', () => {
    const renders = [120, 90, 60].map((durationMs, i) =>
      event({
        id: `r${i}`,
        type: 'render',
        label: `Row ${i}`,
        durationMs,
        timestamp: 9_000 + i,
      }),
    );
    const request = event({
      id: 'n',
      label: 'GET /broken',
      severity: 'error',
      durationMs: 40,
      timestamp: 9_100,
    });
    const target = event({ type: 'error', severity: 'error' });
    render(
      <TimelineEventDetail
        event={target}
        events={[...renders, request, target]}
        network={[]}
      />,
    );
    expect(
      screen.getByText(
        'Possible causes:\nGET /broken (40 ms)\nRow 0 render (120 ms)\nRow 1 render (90 ms)\nand 1 more',
      ),
    ).toBeTruthy();
  });

  it('does not blame a successful request for an error', () => {
    const healthy = event({ id: 'c', durationMs: 20, timestamp: 9_000 });
    const target = event({ type: 'error', severity: 'error' });
    render(
      <TimelineEventDetail
        event={target}
        events={[healthy, target]}
        network={[]}
      />,
    );
    expect(
      screen.getByText('No correlated causes for this event.'),
    ).toBeTruthy();
  });
});

describe('event causes', () => {
  it('still lists a successful request behind a severe FPS drop', () => {
    const healthy = event({ id: 'c', durationMs: 20, timestamp: 9_000 });
    const drop = event({ type: 'fps', severity: 'error' });
    render(
      <TimelineEventDetail
        event={drop}
        events={[healthy, drop]}
        network={[]}
      />,
    );
    expect(screen.getByText(/^Possible cause: /)).toBeTruthy();
  });
});

describe('layout and copy', () => {
  it('splits the bar into equal halves around the pill', () => {
    render(<NavBar center={<View testID="pill" />} />);
    const flexed = screen.UNSAFE_root.findAll(
      (node) =>
        (node.type as unknown) === 'View' &&
        StyleSheet.flatten(node.props.style)?.flex === 1,
    );
    expect(flexed).toHaveLength(2);
  });

  it('names one frame, drop or interaction in the singular', () => {
    expect(plural(1, 'frozen frame')).toBe('1 frozen frame');
    expect(plural(2, 'FPS drop')).toBe('2 FPS drops');
  });

  it('says which store a key count is for, when there are several', async () => {
    const store = (name: string) => ({
      name,
      getAllKeys: () => Promise.resolve(['k']),
      get: () => Promise.resolve('v'),
      set: () => Promise.resolve(),
      remove: () => Promise.resolve(),
    });
    AppInspector.configure({ storages: [store('one')] });
    const single = render(<StorageTab />);
    expect(await screen.findByText(/^1 key · /)).toBeTruthy();
    single.unmount();
    AppInspector.configure({ storages: [store('one'), store('two')] });
    render(<StorageTab />);
    expect(await screen.findByText(/^1 key in one/)).toBeTruthy();
  });
});

describe('values', () => {
  it('gives no screen score for a replayed moment', () => {
    AppInspector.getStore().setScreens([
      { screen: 'Catalog', score: 65 },
    ] as never);
    render(<InspectorModal visible />);
    // Live first, so the pause is what removes it.
    expect(screen.getByText(/Catalog 65/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('inspector-pause-toggle'));
    expect(screen.queryByText(/Catalog 65/)).toBeNull();
  });

  it('labels a frame with nothing printable by its size', () => {
    const frame = {
      seq: 1,
      direction: 'in' as const,
      kind: 'text' as const,
      bytes: 4,
      timestamp: 0,
      preview: '\u0001\u0002\u0003\u0004',
    };
    expect(frameSummary(frame)).toBe('text 4 bytes, not printable');
  });

  it('closes the keyboard when an edit is cancelled', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const adapter = asyncStorageAdapter({
      getAllKeys: () => Promise.resolve(['k']),
      getItem: () => Promise.resolve('v'),
      setItem: () => Promise.resolve(),
      removeItem: () => Promise.resolve(),
    });
    render(
      <StorageDetail
        adapter={adapter}
        name="k"
        onDeleted={jest.fn()}
        onChanged={jest.fn()}
      />,
    );
    fireEvent.press(await screen.findByText('Edit'));
    fireEvent.press(screen.getByText('Cancel'));
    expect(dismiss).toHaveBeenCalled();
    dismiss.mockRestore();
  });
});

describe('a phone on its side', () => {
  const store = asyncStorageAdapter({
    getAllKeys: () => Promise.resolve([]),
    getItem: () => Promise.resolve(null),
    setItem: () => Promise.resolve(),
    removeItem: () => Promise.resolve(),
  });
  const sections = ['timeline', 'network', 'logs', 'push', 'storage'] as const;
  const upright = {
    window: Dimensions.get('window'),
    screen: Dimensions.get('screen'),
  };
  const titlesInList = (): number =>
    screen.UNSAFE_getByType(FlatList).findAllByType(LargeTitle).length;
  const open = (section: (typeof sections)[number]): void => {
    AppInspector.configure({ storages: [store] });
    render(<InspectorModal visible initialTab={section} />);
  };
  afterEach(() => act(() => Dimensions.set(upright)));

  it.each(sections)('scrolls the %s title and filters with the list', (key) => {
    const side = { width: 850, height: 400, scale: 3, fontScale: 1 };
    open(key);
    act(() => Dimensions.set({ window: side, screen: side }));
    expect(titlesInList()).toBe(1);
  });

  it.each(sections)('keeps the %s title above the list upright', (key) => {
    open(key);
    expect(titlesInList()).toBe(0);
    expect(screen.UNSAFE_getAllByType(LargeTitle)).toHaveLength(1);
  });
});

describe('what real touches found', () => {
  it('names the screen the app is on after a tap that left another one', () => {
    act(() => {
      const timeline = AppInspector.getTimeline();
      timeline.trackNavigation('Product');
      timeline.trackNavigation('Catalog');
      timeline.add({
        type: 'interaction',
        label: 'product-back',
        durationMs: 31,
        screen: 'Product',
      });
    });
    render(<InspectorModal visible />);
    expect(screen.getByTestId('inspector-hub-subtitle')).toHaveTextContent(
      /on Catalog$/,
    );
  });

  it('keeps the cause card above the timeline to the three main causes', () => {
    act(() => {
      const timeline = AppInspector.getTimeline();
      for (let i = 1; i <= 30; i++) {
        timeline.trackNetwork({
          method: 'GET',
          url: `https://cdn.shop.dev/${i}.webp`,
          durationMs: i,
          status: 200,
        });
      }
      timeline.trackFpsDrop(60, 25);
    });
    render(<InspectorModal visible initialTab="timeline" />);
    expect(screen.getByText(/^Possible causes:/)).toHaveTextContent(
      /30\.webp.*29\.webp.*28\.webp.*and 27 more$/s,
    );
  });

  it('calls a console warning a warning, not an error', () => {
    act(() => {
      AppInspector.getTimeline().trackError('Image cache is full', 'warn');
    });
    render(<InspectorModal visible initialTab="timeline" />);
    expect(screen.getByText(/^Warning( ·|$)/)).toBeTruthy();
    fireEvent.press(screen.getByText('Image cache is full'));
    expect(screen.getByText(/^Warning event/)).toBeTruthy();
  });
});
