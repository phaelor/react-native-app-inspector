import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AppInspector } from '../src/core';
import { CopyButton } from '../src/ui/panel/CopyButton';

describe('CopyButton', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    AppInspector.stop();
    AppInspector.configure();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows Copied for 1.5 s after a copy that worked', () => {
    const setString = jest.fn();
    AppInspector.configure({ clipboard: { setString } });
    const { getByText } = render(
      <CopyButton label="Copy it" getText={() => 'text'} />,
    );
    fireEvent.press(getByText('Copy it'));
    expect(setString).toHaveBeenCalledWith('text');
    expect(getByText('Copied ✓')).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(getByText('Copy it')).toBeTruthy();
  });

  it('shows Copy failed for 1.5 s when the clipboard throws', () => {
    AppInspector.configure({
      clipboard: {
        setString: () => {
          throw new Error('denied');
        },
      },
    });
    const { getByText, queryByText } = render(
      <CopyButton label="Copy it" getText={() => 'text'} />,
    );
    fireEvent.press(getByText('Copy it'));
    expect(getByText('Copy failed')).toBeTruthy();
    expect(queryByText('Copied ✓')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(getByText('Copy it')).toBeTruthy();
  });
});

describe('monospace font', () => {
  function monoOn(os: 'ios' | 'android'): unknown {
    let family: unknown;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { Platform } = require('react-native');
      Platform.select = (spec: Record<string, unknown>) =>
        os in spec ? spec[os] : spec.default;
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      family = require('../src/ui/panel/mono').MONO;
    });
    return family;
  }

  it('uses Menlo on iOS and the system monospace on Android, never Courier', () => {
    expect(monoOn('ios')).toBe('Menlo');
    expect(monoOn('android')).toBe('monospace');
  });

  it('is the only monospace font the panel names', () => {
    const dir = join(__dirname, '../src/ui/panel');
    const offenders = readdirSync(dir).filter(
      (file) =>
        file !== 'mono.ts' &&
        /Menlo|Courier|'monospace'/.test(readFileSync(join(dir, file), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
