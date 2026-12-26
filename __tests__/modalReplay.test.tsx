import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Modal, Share, StyleSheet } from 'react-native';
import { AppInspector } from '../src/core';
import { InspectorModal } from '../src/ui';
import {
  ThemeProvider,
  darkTheme,
  resolveTheme,
  lightTheme,
} from '../src/ui/theme';
import {
  resetController,
  seedPreviousSession,
} from './helpers/previousSession';
import { goBack, openSection, toggleLive } from './helpers/shell';

type EventInput = Parameters<
  ReturnType<typeof AppInspector.getTimeline>['add']
>[0];

function addEvent(input: EventInput): void {
  act(() => {
    AppInspector.getTimeline().add(input);
  });
}

function addLiveEvents(t: number): void {
  addEvent({ type: 'lifecycle', label: 'EarlyEvent', timestamp: t - 9000 });
  addEvent({ type: 'lifecycle', label: 'MidEvent', timestamp: t - 4000 });
  addEvent({ type: 'lifecycle', label: 'LateEvent', timestamp: t - 1000 });
}

const readout = (): string =>
  String(
    screen.getByTestId('inspector-scrubber-readout', {
      includeHiddenElements: true,
    }).props.children,
  );

const press = (testID: string): void => {
  fireEvent.press(screen.getByTestId(testID));
};

afterEach(resetController);

describe('<InspectorModal /> replay', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  it('pauses from the header into a scrubber and goes live again', () => {
    const t = Date.now();
    addLiveEvents(t);
    render(<InspectorModal visible initialTab="timeline" />);
    expect(screen.queryByTestId('inspector-scrubber-track')).toBeNull();
    expect(screen.queryByTestId('inspector-mode-caption')).toBeNull();
    expect(screen.getByText('LateEvent')).toBeTruthy();

    press('inspector-pause-toggle');
    expect(screen.getByTestId('inspector-scrubber-track')).toBeTruthy();
    expect(screen.getByText('Paused')).toBeTruthy();
    expect(screen.getByLabelText('Go live')).toBeTruthy();
    expect(readout()).toBe('At pause');

    addEvent({ type: 'lifecycle', label: 'AfterPause' });
    expect(screen.queryByText('AfterPause')).toBeNull();

    press('inspector-scrubber-prev');
    expect(screen.getByText('LateEvent')).toBeTruthy();
    press('inspector-scrubber-prev');
    expect(screen.getByText('MidEvent')).toBeTruthy();
    expect(screen.queryByText('LateEvent')).toBeNull();

    press('inspector-pause-toggle');
    expect(screen.queryByTestId('inspector-scrubber-track')).toBeNull();
    expect(screen.queryByTestId('inspector-mode-caption')).toBeNull();
    expect(screen.getByText('AfterPause')).toBeTruthy();
    expect(screen.getByText('LateEvent')).toBeTruthy();
  });

  it('counts only the errors up to the cursor on the Timeline row', () => {
    const t = Date.now();
    addEvent({
      type: 'error',
      label: 'OldError',
      severity: 'error',
      timestamp: t - 8000,
    });
    addEvent({
      type: 'error',
      label: 'NewError',
      severity: 'error',
      timestamp: t - 1000,
    });
    render(<InspectorModal visible />);
    expect(screen.getByText('2 errors')).toBeTruthy();
    press('inspector-pause-toggle');
    press('inspector-scrubber-prev');
    press('inspector-scrubber-prev');
    expect(screen.queryByText('2 errors')).toBeNull();
    expect(screen.getByText('1 error')).toBeTruthy();
  });

  it('reaches the same state from Settings', () => {
    addLiveEvents(Date.now());
    render(<InspectorModal visible initialTab="timeline" />);
    openSection('settings');
    toggleLive();
    expect(screen.getByTestId('inspector-scrubber-track')).toBeTruthy();
    expect(screen.getByTestId('inspector-live-switch').props.value).toBe(false);
    toggleLive();
    expect(screen.queryByTestId('inspector-scrubber-track')).toBeNull();
  });

  it('keeps the cursor when the modal is closed and reopened', () => {
    addLiveEvents(Date.now());
    const view = render(<InspectorModal visible initialTab="timeline" />);
    press('inspector-pause-toggle');
    press('inspector-scrubber-prev');
    press('inspector-scrubber-prev');
    const before = readout();
    expect(before).not.toBe('At pause');

    view.rerender(<InspectorModal visible={false} />);
    expect(screen.queryByTestId('inspector-scrubber-track')).toBeNull();
    view.rerender(<InspectorModal visible initialTab="timeline" />);
    expect(screen.getByTestId('inspector-scrubber-track')).toBeTruthy();
    expect(readout()).toBe(before);
    expect(screen.getByText('MidEvent')).toBeTruthy();
    expect(screen.queryByText('LateEvent')).toBeNull();
  });

  it('leaves a detail on system back before closing, never leaving the pause', () => {
    const onClose = jest.fn();
    addLiveEvents(Date.now());
    render(<InspectorModal visible initialTab="timeline" onClose={onClose} />);
    press('inspector-pause-toggle');
    fireEvent.press(screen.getByText('LateEvent'));
    expect(screen.getByLabelText('Back to Timeline')).toBeTruthy();

    act(() => screen.UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Back to Timeline')).toBeNull();
    expect(screen.getByTestId('inspector-scrubber-track')).toBeTruthy();

    // The section, then the overview beneath it.
    act(() => screen.UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).not.toHaveBeenCalled();
    act(() => screen.UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('inspector-mode-caption')).toBeTruthy();
  });

  it('clears the live session from a pause and resumes', () => {
    const clear = jest.spyOn(AppInspector, 'clear');
    addLiveEvents(Date.now());
    render(<InspectorModal visible initialTab="timeline" />);
    press('inspector-pause-toggle');
    openSection('settings');
    fireEvent.press(screen.getByText('Clear session'));
    expect(clear).toHaveBeenCalled();
    expect(screen.queryByTestId('inspector-scrubber-track')).toBeNull();
    clear.mockRestore();
  });

  it.each([
    ['light', lightTheme],
    ['dark', darkTheme],
  ])('draws the caption and Go live from the %s theme', (_name, theme) => {
    addLiveEvents(Date.now());
    render(
      <ThemeProvider value={theme}>
        <InspectorModal visible initialTab="timeline" />
      </ThemeProvider>,
    );
    press('inspector-pause-toggle');
    const tokens = resolveTheme(theme);
    const caption = screen.getByTestId('inspector-mode-caption');
    const toggle = screen.getByTestId('inspector-pause-toggle');
    const [dot] = toggle.findAll(
      (node) =>
        StyleSheet.flatten(node.props.style)?.backgroundColor ===
        tokens.warnDot,
    );
    expect(dot).toBeDefined();
    expect(StyleSheet.flatten(caption.props.style)).toMatchObject({
      color: tokens.label,
    });
  });

  describe('previous session', () => {
    const now = Date.now();
    const crashed = {
      startedAt: now - 30_000,
      events: [
        {
          id: 'p1',
          type: 'lifecycle' as const,
          label: 'SavedEarly',
          timestamp: now - 20_000,
          sinceStartMs: 10_000,
          severity: 'info' as const,
        },
        {
          id: 'p2',
          type: 'error' as const,
          label: 'SavedCrash',
          timestamp: now - 3000,
          sinceStartMs: 27_000,
          severity: 'error' as const,
          data: { fatal: true },
        },
      ],
    };

    const openSettings = (): void => {
      openSection('settings');
    };

    it('says so when there is none, and offers nothing to open', () => {
      render(<InspectorModal visible initialTab="timeline" />);
      openSettings();
      const row = screen.getByTestId('inspector-previous-session-row');
      expect(row.props.accessibilityState.disabled).toBe(true);
      expect(screen.getByText('Previous session')).toBeTruthy();
      expect(screen.getByText('Off · no storage')).toBeTruthy();
      fireEvent.press(row);
      expect(screen.queryByTestId('inspector-mode-caption')).toBeNull();
    });

    it('reads "None" once the saved session was cleared', async () => {
      await seedPreviousSession(crashed);
      act(() => AppInspector.clear());
      render(<InspectorModal visible initialTab="timeline" />);
      openSettings();
      expect(screen.getByText('None')).toBeTruthy();
      expect(screen.queryByTestId('inspector-crash-banner')).toBeNull();
    });

    it('offers a crashed session on the overview and opens it at the crash', async () => {
      await seedPreviousSession(crashed);
      addEvent({ type: 'lifecycle', label: 'LiveNow' });
      render(<InspectorModal visible initialTab="network" />);
      // The banner belongs to the overview.
      expect(screen.queryByTestId('inspector-crash-banner')).toBeNull();
      goBack();
      const banner = screen.getByTestId('inspector-crash-banner');
      expect(banner.props.accessibilityLabel).toMatch(
        /^Previous session crashed at \d\d:\d\d\. Open it\.$/,
      );

      const said = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => undefined);
      said.mockClear();
      fireEvent.press(banner);
      expect(said.mock.calls).toEqual([['Previous session, at the crash']]);
      said.mockRestore();
      expect(screen.getByText('Previous session')).toBeTruthy();
      expect(readout()).toBe('At the crash');
      expect(screen.getByText('SavedCrash')).toBeTruthy();
      expect(screen.queryByText('LiveNow')).toBeNull();

      openSettings();
      const clear = jest.spyOn(AppInspector, 'clear');
      const clearRow = screen.getByTestId('inspector-clear-session');
      expect(clearRow.props.accessibilityState.disabled).toBe(true);
      fireEvent.press(clearRow);
      expect(clear).not.toHaveBeenCalled();
      clear.mockRestore();
      expect(screen.getByText('Live session only')).toBeTruthy();
      expect(screen.getByText('Viewing')).toBeTruthy();
      expect(screen.getByTestId('inspector-live-switch').props.value).toBe(
        false,
      );

      press('inspector-pause-toggle');
      expect(screen.queryByTestId('inspector-scrubber-track')).toBeNull();
      expect(screen.queryByTestId('inspector-mode-caption')).toBeNull();
      openSection('timeline');
      expect(screen.getByText('LiveNow')).toBeTruthy();
      // Opened once this run: the banner does not come back.
      expect(screen.queryByTestId('inspector-crash-banner')).toBeNull();
    });

    it('shows no banner for a session that ended without a crash', async () => {
      await seedPreviousSession({
        startedAt: crashed.startedAt,
        events: crashed.events.slice(0, 1),
      });
      render(<InspectorModal visible initialTab="timeline" />);
      expect(screen.queryByTestId('inspector-crash-banner')).toBeNull();
      openSettings();
      expect(screen.getByText(/^Saved · \d\d:\d\d$/)).toBeTruthy();
      fireEvent.press(screen.getByTestId('inspector-previous-session-row'));
      expect(screen.getByText('Previous session')).toBeTruthy();
      expect(readout()).toBe('At the last save');
    });

    it('opens from Settings while paused, dropping the pause', async () => {
      await seedPreviousSession(crashed);
      render(<InspectorModal visible initialTab="timeline" />);
      press('inspector-pause-toggle');
      openSettings();
      fireEvent.press(screen.getByText('Open previous session'));
      expect(screen.getByText('Previous session')).toBeTruthy();
      press('inspector-pause-toggle');
      expect(screen.queryByTestId('inspector-mode-caption')).toBeNull();
    });

    it('shares the saved session while viewing it and the live one otherwise', async () => {
      await seedPreviousSession(crashed);
      addEvent({ type: 'lifecycle', label: 'LiveNow' });
      const share = jest.spyOn(Share, 'share').mockResolvedValue({
        action: Share.sharedAction,
        activityType: undefined,
      });
      render(<InspectorModal visible initialTab="timeline" />);
      openSettings();
      fireEvent.press(screen.getByLabelText('Share inspector session'));
      expect(share.mock.calls[0]?.[0].message).toContain('LiveNow');

      fireEvent.press(screen.getByTestId('inspector-previous-session-row'));
      openSettings();
      fireEvent.press(screen.getByLabelText('Share previous session'));
      const message = share.mock.calls[1]?.[0].message ?? '';
      expect(message).toContain('SavedCrash');
      expect(message).not.toContain('LiveNow');
      share.mockRestore();
    });
  });
});
