import { act, fireEvent, render, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { InspectorModal } from '../src/ui';
import { AppInspector } from '../src/core';
import { darkTheme, lightTheme, resolveTheme } from '../src/ui/theme';
import { ThemeProvider } from '../src/ui';

const tap = (label: string, ms: number, screen?: string): string =>
  AppInspector.getTimeline().trackInteraction(label, ms, screen).id;

describe.each([
  ['light', lightTheme],
  ['dark', darkTheme],
])('Taps section (%s)', (_name, theme) => {
  const colors = resolveTheme(theme);

  beforeEach(() => {
    AppInspector.stop();
    AppInspector.configure();
    AppInspector.clear();
  });

  const open = () =>
    render(
      <ThemeProvider value={theme}>
        <InspectorModal visible initialTab="interactions" />
      </ThemeProvider>,
    );
  const color = (node: { props: { style?: unknown } }) =>
    StyleSheet.flatten(node.props.style as never) as {
      color?: string;
      backgroundColor?: string;
    };

  it('has no figures before the first tap', () => {
    const view = open();
    expect(view.getByText(/No taps measured yet/)).toBeTruthy();
    expect(view.queryByTestId('inspector-taps-average')).toBeNull();
    expect(view.queryByText(/measured ·/)).toBeNull();
    expect(view.getByTestId('inspector-interactions-search')).toBeTruthy();
  });

  it('sums up the taps and tones each row by its latency', () => {
    const view = open();
    let ids: string[] = [];
    act(() => {
      ids = [
        tap('Place order', 340, 'Checkout'),
        tap('Product card', 128, 'Catalog'),
        tap('Add to cart', 40),
      ];
    });
    const stat = (name: string) =>
      view.getByTestId(`inspector-taps-${name}`).props.accessibilityLabel;

    expect(
      view.getByText('3 measured · time from tap to response'),
    ).toBeTruthy();
    expect(stat('average')).toBe('Average, 169 ms');
    expect(stat('worst')).toBe('Worst, 340 ms');
    expect(stat('slow')).toBe('Slow, over 100 ms, 2');
    const worst = within(view.getByTestId('inspector-taps-worst'));
    expect(color(worst.getByText('340 ms')).color).toBe(colors.badText);

    expect(view.getByText(/^Checkout · \d+:\d\d$/)).toBeTruthy();
    expect(view.getByText(/^\d+:\d\d$/)).toBeTruthy();
    expect(color(view.getByText('128 ms')).color).toBe(colors.warnText);
    expect(color(view.getByText('40 ms')).color).toBe(colors.goodText);
    expect(
      ids.map(
        (id) =>
          color(view.getByTestId(`inspector-taps-dot-${id}`)).backgroundColor,
      ),
    ).toEqual([colors.badText, colors.warnDot, colors.goodText]);
  });

  it('searches the rows and keeps the totals', () => {
    const view = open();
    act(() => {
      tap('Place order', 340);
      tap('Add to cart', 40);
    });
    fireEvent.changeText(
      view.getByTestId('inspector-interactions-search'),
      'CART',
    );
    expect(view.getByText('Add to cart')).toBeTruthy();
    expect(view.queryByText('Place order')).toBeNull();
    expect(
      view.getByTestId('inspector-taps-average').props.accessibilityLabel,
    ).toBe('Average, 190 ms');

    fireEvent.changeText(
      view.getByTestId('inspector-interactions-search'),
      'zzz',
    );
    expect(view.getByText('No taps match this search.')).toBeTruthy();
  });
});
