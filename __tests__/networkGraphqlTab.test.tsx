import { act, fireEvent, render } from '@testing-library/react-native';
import { InspectorModal } from '../src/ui';
import { AppInspector } from '../src/core';
import type { NetworkLogEntry } from '../src/core/types';
import { isFailedRequest } from '../src/ui/panel/NetworkTab';
import { goBack, openSection } from './helpers/shell';

function push(over: Partial<NetworkLogEntry> = {}): void {
  act(() => {
    AppInspector.getStore().pushNetwork({
      id: 'n1',
      method: 'POST',
      url: 'https://api.example.com/orders',
      status: 200,
      startedAt: Date.now(),
      durationMs: 40,
      ...over,
    });
  });
}

const baseEntry: NetworkLogEntry = {
  id: 'b',
  method: 'POST',
  url: 'https://api.example.com/graphql',
  status: 200,
  startedAt: 0,
};

const cart: Partial<NetworkLogEntry> = {
  id: 'g1',
  url: 'https://api.example.com/graphql?x=1',
  graphql: { type: 'query', name: 'GetCart', field: 'cart', count: 1 },
};

describe('GraphQL in the Network tab', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  it('titles the row with the operation and keeps the endpoint below', () => {
    const { getByText, queryByText } = render(
      <InspectorModal visible initialTab="network" />,
    );
    push(cart);
    expect(getByText('query GetCart')).toBeTruthy();
    expect(getByText('api.example.com/graphql')).toBeTruthy();
    expect(queryByText('/graphql?x=1')).toBeNull();
  });

  it('renders requests without GraphQL as before', () => {
    const { getByText, queryByText } = render(
      <InspectorModal visible initialTab="network" />,
    );
    push();
    expect(getByText('/orders')).toBeTruthy();
    expect(getByText('api.example.com')).toBeTruthy();
    expect(queryByText('GraphQL')).toBeNull();
  });

  it('shows a batch count and an upload mark', () => {
    const { getByText } = render(
      <InspectorModal visible initialTab="network" />,
    );
    push({
      id: 'g2',
      graphql: { type: 'mutation', name: 'Save', count: 3, upload: true },
    });
    expect(getByText('mutation Save +2')).toBeTruthy();
    expect(getByText(/upload/)).toBeTruthy();
  });

  it('adds a GraphQL filter only once there is a GraphQL request', () => {
    const { getByText, queryByText } = render(
      <InspectorModal visible initialTab="network" />,
    );
    push();
    expect(queryByText('GraphQL')).toBeNull();
    push(cart);
    fireEvent.press(getByText('GraphQL'));
    expect(queryByText('/orders')).toBeNull();
    expect(getByText('query GetCart')).toBeTruthy();
  });

  it('finds an operation by name in the search', () => {
    const { getByText, queryByText, getByPlaceholderText } = render(
      <InspectorModal visible initialTab="network" />,
    );
    push();
    push(cart);
    fireEvent.changeText(getByPlaceholderText('Search requests…'), 'getcart');
    expect(getByText('query GetCart')).toBeTruthy();
    expect(queryByText('/orders')).toBeNull();
  });

  it('shows the first error in the row and the details in a GraphQL section', () => {
    const { getByText } = render(
      <InspectorModal visible initialTab="network" />,
    );
    push({
      ...cart,
      graphql: {
        ...cart.graphql!,
        count: 1,
        errors: 2,
        errorCode: 'FORBIDDEN',
      },
      responseBody: { errors: [{ message: 'Not allowed' }, { message: 'b' }] },
    });
    expect(getByText('Not allowed')).toBeTruthy();
    fireEvent.press(getByText('query GetCart'));
    expect(getByText('GraphQL')).toBeTruthy();
    expect(getByText('FORBIDDEN')).toBeTruthy();
    expect(getByText('2')).toBeTruthy();
    expect(getByText('Not allowed')).toBeTruthy();
  });

  it('masks a token in the first error', () => {
    const { getByText, queryByText } = render(
      <InspectorModal visible initialTab="network" />,
    );
    push({
      ...cart,
      graphql: { ...cart.graphql!, count: 1, errors: 1 },
      responseBody: {
        errors: [{ message: 'Bearer SENTINELabcdefghijklmnopqrstuvwxyz0123' }],
      },
    });
    expect(getByText(/^Bearer/)).toBeTruthy();
    expect(queryByText(/SENTINEL/)).toBeNull();
  });

  it('shows the first 8 characters of a persisted hash, not the rest', () => {
    const hash = 'deadbeef' + '0123456789abcdef'.repeat(3);
    const { getByText, queryByText } = render(
      <InspectorModal visible initialTab="network" />,
    );
    push({
      id: 'p1',
      graphql: { name: 'GetCart', count: 1, persisted: true },
      requestBody: {
        operationName: 'GetCart',
        extensions: { persistedQuery: { sha256Hash: hash } },
      },
    });
    fireEvent.press(getByText('persisted GetCart'));
    expect(getByText('deadbeef')).toBeTruthy();
    expect(queryByText(new RegExp(`^${hash}$`))).toBeNull();
  });

  describe('errors in a 200 response', () => {
    it('are failed requests: filter and tab count', () => {
      const { getByText, queryByText } = render(
        <InspectorModal visible initialTab="network" />,
      );
      push();
      push({
        ...cart,
        graphql: { type: 'query', name: 'GetCart', count: 1, errors: 3 },
      });
      // Hub value: one failed request, however many errors it carries.
      goBack();
      expect(getByText('1 failed')).toBeTruthy();
      openSection('network');
      fireEvent.press(getByText(/^Failed/));
      expect(queryByText('/orders')).toBeNull();
      expect(getByText('query GetCart')).toBeTruthy();
    });

    it('do not count a clean response', () => {
      const { getByText, queryByText } = render(
        <InspectorModal visible initialTab="network" />,
      );
      push(cart);
      expect(isFailedRequest({ ...baseEntry, graphql: { count: 1 } })).toBe(
        false,
      );
      fireEvent.press(getByText(/^Failed/));
      expect(queryByText('query GetCart')).toBeNull();
      expect(getByText('No failed requests.')).toBeTruthy();
    });
  });
});
