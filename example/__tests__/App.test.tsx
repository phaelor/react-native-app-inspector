/**
 * @format
 */

import 'react-native';
import React from 'react';
import App from '../App';

// Note: import explicitly to use the types shipped with jest.
import {afterEach, beforeEach, expect, it, jest} from '@jest/globals';

// Note: test renderer must be required after react-native.
import renderer from 'react-test-renderer';

const PRODUCTS = {
  total: 2,
  products: [
    {id: 1, title: 'Table Lamp', price: 49.99, rating: 4.4, category: 'home'},
    {id: 2, title: 'Carbon Steel Wok', price: 29.99, rating: 4.1},
    {title: 'Row without an id is dropped'},
  ],
};

const CATEGORIES = [{slug: 'home', name: 'Home'}];

const realFetch = global.fetch;

beforeEach(() => {
  global.fetch = jest.fn((input: unknown) =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve(
          String(input).includes('/categories') ? CATEGORIES : PRODUCTS,
        ),
    }),
  ) as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = realFetch;
});

it('renders the catalog from the API', async () => {
  let tree!: renderer.ReactTestRenderer;
  await renderer.act(async () => {
    tree = renderer.create(<App />);
  });

  try {
    const ids = tree.root
      .findAll(node => String(node.props.testID).startsWith('product-'))
      .map(node => node.props.testID);
    expect(new Set(ids)).toEqual(
      new Set(['product-grid', 'product-1', 'product-2']),
    );
    expect(
      tree.root.findAllByProps({
        accessibilityLabel: 'Table Lamp, $49.99, rated 4.4',
      }).length,
    ).toBeGreaterThan(0);
  } finally {
    // Unmount so InspectorRoot stops capture and no timers outlive the test.
    renderer.act(() => tree.unmount());
  }
});
