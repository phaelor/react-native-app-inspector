import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { InspectorState } from '../src/core';
import { InspectorModal } from '../src/ui/InspectorModal';
import { AppInspector } from '../src/core';
import type { PerformanceSample, ScreenProfile } from '../src/core/types';
import { asyncStorageAdapter } from '../src/modules/storage';
import type { ReplayView } from '../src/ui/replay/view';
import { PerformanceTab } from '../src/ui/panel/PerformanceTab';
import { ScreensTab } from '../src/ui/panel/ScreensTab';
import { StartupTab } from '../src/ui/panel/StartupTab';
import { StorageTab } from '../src/ui/panel/StorageTab';
import * as durationModule from '../src/ui/panel/duration';
import * as toneModule from '../src/ui/panel/tone';

const stateWith = (over: Partial<InspectorState>): InspectorState => ({
  ...AppInspector.getStore().getState(),
  ...over,
});

const sample = (
  i: number,
  over: Partial<PerformanceSample> = {},
): PerformanceSample => ({
  timestamp: 1_000_000 + i * 1000,
  jsFps: 60,
  uiFps: 0,
  jankyFrames: 0,
  longestFrameMs: 16,
  ...over,
});

const profile = (
  name: string,
  score: number,
  over: Partial<ScreenProfile> = {},
): ScreenProfile => ({
  screen: name,
  visits: 1,
  score,
  render: { commits: 0, avgMs: 0, slowRenders: 0, worstMs: 0 },
  fps: { average: 0, drops: 0, jank: 0, frozen: 0 },
  memory: {},
  network: { requests: 0, slowRequests: 0, worstMs: 0 },
  interactions: { count: 0, slowCount: 0, worstMs: 0 },
  problems: [],
  ...over,
});

const previous = (startup: boolean) =>
  ({ previous: true, present: { startup } }) as unknown as ReplayView;

afterEach(() => AppInspector.configure());

describe('<PerformanceTab />', () => {
  it('charts and summarizes the same readings, leaving out zeros', () => {
    const performance = [
      sample(0, { jsFps: 0 }),
      sample(1, { jsFps: 58 }),
      sample(2, { jsFps: 31 }),
      sample(3, { jsFps: 58 }),
    ];
    render(<PerformanceTab state={stateWith({ performance })} />);
    expect(
      screen.getByLabelText('JS frame rate, average 49, lowest 31'),
    ).toBeTruthy();
    expect(screen.getByText('Lowest 31')).toBeTruthy();
    expect(screen.getByText('Average 49')).toBeTruthy();
    expect(screen.getByText('last 3 s')).toBeTruthy();
    expect(screen.getByText('Live · sampled every second')).toBeTruthy();
    // No UI, CPU, memory or heap readings: nothing is drawn for them.
    expect(screen.queryByText(/^UI /)).toBeNull();
    expect(screen.queryByText('CPU')).toBeNull();
    expect(screen.queryByText('Memory')).toBeNull();
    expect(screen.queryByText('JS heap')).toBeNull();
  });

  it('counts jank over the charted span, so a past freeze stays visible', () => {
    const performance = [
      sample(0, { jsFps: 24, jankyFrames: 3, longestFrameMs: 907 }),
      sample(1, { jankyFrames: 1, longestFrameMs: 60 }),
      sample(2),
    ];
    render(<PerformanceTab state={stateWith({ performance })} />);
    expect(screen.getByText('Lowest 24')).toBeTruthy();
    expect(screen.getByText('4 in 2 s')).toBeTruthy();
    expect(screen.getByText('907 ms')).toBeTruthy();
  });

  it('reads zero jank at a moment before the first charted sample', () => {
    render(
      <PerformanceTab
        state={stateWith({ performance: [] })}
        view={previous(false)}
        sample={sample(0)}
        t={999_900}
      />,
    );
    expect(screen.getByText('0 ms')).toBeTruthy();
  });

  it('shows the CPU, memory and heap readings when sampled', () => {
    const performance = [
      sample(0, {
        uiFps: 59,
        cpuPercent: 0,
        usedMemoryMb: 184,
        jsHeapUsedMb: 96,
      }),
    ];
    render(<PerformanceTab state={stateWith({ performance })} />);
    expect(screen.getByText('UI 59')).toBeTruthy();
    expect(screen.getByText('CPU')).toBeTruthy();
    expect(screen.getByText('Memory')).toBeTruthy();
    expect(screen.getByText('96 MB')).toBeTruthy();
  });
});

describe('<ScreensTab />', () => {
  it('lists the lowest score first without reordering the state', () => {
    const screens = [
      profile('Home', 93, { loadTimeMs: 320 }),
      profile('Catalog', 62, { loadTimeMs: 1380 }),
    ];
    render(<ScreensTab state={stateWith({ screens })} />);
    expect(
      screen
        .getAllByTestId('inspector-screen-row')
        .map((row) => row.props.accessibilityLabel),
    ).toEqual([
      'Catalog, score 62, Healthy · loads in 1.38 s',
      'Home, score 93, Healthy · loads in 320 ms',
    ]);
    expect(screens.map((s) => s.screen)).toEqual(['Home', 'Catalog']);
  });

  it('explains a screen, keeping every recorded metric', () => {
    const screens = [
      profile('Catalog', 40, {
        visits: 3,
        render: { commits: 14, avgMs: 6, slowRenders: 1, worstMs: 40 },
        fps: { average: 52, drops: 1, jank: 0, frozen: 2 },
        memory: { increaseMb: 18 },
        network: { requests: 9, slowRequests: 1, worstMs: 1120 },
        interactions: { count: 6, slowCount: 1, worstMs: 128 },
        problems: [
          { kind: 'network', severity: 'warn', label: '1 slow request(s)' },
        ],
      }),
    ];
    render(<ScreensTab state={stateWith({ screens })} />);
    fireEvent.press(screen.getByTestId('inspector-screen-row'));
    for (const text of [
      'Visited 3 times',
      'Poor',
      '1 slow request(s)',
      '14 · 6 ms average · 40 ms max',
      '52 fps average · 1 drop · 2 frozen',
      '+18 MB',
      '9 requests · 1 slow',
      '6 · 128 ms worst',
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.queryByText('Load')).toBeNull();
  });
});

describe('<StartupTab />', () => {
  it('shows the time to interactive and the marks', () => {
    const startup = {
      timeToInteractiveMs: 1240,
      marks: [{ name: 'interactive', at: 0, sinceStartMs: 1240 }],
    };
    render(<StartupTab state={stateWith({ startup })} />);
    expect(screen.getByText('1.24')).toBeTruthy();
    expect(screen.getByText('seconds')).toBeTruthy();
    expect(screen.getByText('1.24 s')).toBeTruthy();
  });

  it('says it is not marked, and does not call a saved start this one', () => {
    render(
      <StartupTab
        state={stateWith({ startup: { marks: [] } })}
        view={previous(true)}
      />,
    );
    expect(screen.getByText('Not marked')).toBeTruthy();
    expect(screen.getByText('Cold start of the previous session')).toBeTruthy();
    expect(screen.getByText(/AppInspector\.mark\(name\)/)).toBeTruthy();
  });
});

describe('<StorageTab /> with several stores', () => {
  const store = (seed: Record<string, string>, name: string) =>
    asyncStorageAdapter(
      {
        getAllKeys: () => Promise.resolve(Object.keys(seed)),
        getItem: (key) => Promise.resolve(seed[key] ?? null),
        setItem: () => Promise.resolve(),
        removeItem: () => Promise.resolve(),
      },
      name,
    );

  it('switches between stores, even ones sharing a name', async () => {
    AppInspector.configure({
      storages: [store({ first: '1' }, 'MMKV'), store({ second: '2' }, 'MMKV')],
    });
    render(<StorageTab />);
    await screen.findByText('first');
    fireEvent.press(screen.getByTestId('inspector-storage-store-1'));
    expect(await screen.findByText('second')).toBeTruthy();
    expect(screen.queryByText('first')).toBeNull();
  });

  it('stays on the section when the store is switched in the modal', async () => {
    AppInspector.configure({
      storages: [store({ first: '1' }, 'One'), store({ second: '2' }, 'Two')],
    });
    render(<InspectorModal visible initialTab="storage" />);
    await screen.findByText('first');
    fireEvent.press(screen.getByTestId('inspector-storage-store-1'));
    expect(await screen.findByText('second')).toBeTruthy();
    expect(screen.getByTestId('inspector-screen-storage')).toBeTruthy();
  });

  it('opens straight on a value, without flashing the list', async () => {
    AppInspector.configure({
      storages: [store({ session: '{"a":1}' }, 'AsyncStorage')],
    });
    render(<StorageTab selectedId="session" onSelect={jest.fn()} />);
    expect(screen.queryByText('Storage')).toBeNull();
    expect(await screen.findByText('AsyncStorage · 7 B · JSON')).toBeTruthy();
  });

  it('keeps the rows while reading the keys again', async () => {
    AppInspector.configure({
      storages: [store({ kept: '1' }, 'AsyncStorage')],
    });
    render(<StorageTab reloadKey={0} />);
    await screen.findByText('kept');
    screen.rerender(<StorageTab reloadKey={1} />);
    expect(screen.getByText('kept')).toBeTruthy();
    await act(() => Promise.resolve());
  });
});

describe('list rows', () => {
  it('leaves an unchanged screen row alone on new state', () => {
    const tone = jest.spyOn(toneModule, 'scoreTone');
    const view = render(
      <ScreensTab
        state={stateWith({ screens: [profile('A', 90), profile('B', 40)] })}
      />,
    );
    tone.mockClear();
    view.rerender(
      <ScreensTab
        state={stateWith({ screens: [profile('A', 90), profile('B', 30)] })}
      />,
    );
    expect(tone.mock.calls).toEqual([[30]]);
    tone.mockRestore();
  });

  it('keeps the startup marks still while nothing about them changes', () => {
    const format = jest.spyOn(durationModule, 'formatDuration');
    const startup = { marks: [{ name: 'a', at: 0, sinceStartMs: 5 }] };
    const view = render(<StartupTab state={stateWith({ startup })} />);
    format.mockClear();
    view.rerender(<StartupTab state={stateWith({ startup })} />);
    expect(format).not.toHaveBeenCalled();
    format.mockRestore();
  });
});
