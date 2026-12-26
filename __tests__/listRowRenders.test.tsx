import type { ComponentType } from 'react';
import { render } from '@testing-library/react-native';
import { AppInspector } from '../src/core';
import type { InspectorState } from '../src/core';
import type { NetworkLogEntry, TimelineEvent } from '../src/core/types';
import { InteractionsTab } from '../src/ui/panel/InteractionsTab';
import { NetworkTab } from '../src/ui/panel/NetworkTab';
import { TimelineTab } from '../src/ui/panel/TimelineTab';

/** Counts reads of a field that only the row's render reads. */
function counted<T extends object>(
  item: T,
  key: keyof T,
): { item: T; reads: () => number } {
  let reads = 0;
  const value = item[key];
  Object.defineProperty(item, key, {
    enumerable: true,
    get: () => {
      reads += 1;
      return value;
    },
  });
  return { item, reads: () => reads };
}

const event = (id: string, type: TimelineEvent['type']): TimelineEvent => ({
  id,
  type,
  label: `event ${id}`,
  timestamp: 1000,
  sinceStartMs: 0,
  severity: 'info',
});

const request = (id: string): NetworkLogEntry => ({
  id,
  method: 'GET',
  url: `https://api.example.com/${id}`,
  status: 200,
  startedAt: 1000,
  durationMs: 5,
});

type Tab = ComponentType<{
  state: InspectorState;
  onSelect: (id: string | null) => void;
}>;

const onSelect = (): void => {};

function check(
  Tab: Tab,
  text: string,
  reads: () => number,
  older: Partial<InspectorState>,
  newer: Partial<InspectorState>,
): void {
  const base = AppInspector.getState();
  const view = render(
    <Tab state={{ ...base, ...older }} onSelect={onSelect} />,
  );
  const first = reads();
  expect(first).toBeGreaterThan(0);

  view.rerender(<Tab state={{ ...base, ...older }} onSelect={onSelect} />);
  view.rerender(<Tab state={{ ...base, ...newer }} onSelect={onSelect} />);
  expect(view.getByText(text)).toBeTruthy();
  expect(reads()).toBe(first);
}

// Every store update reaches the open tab.
describe('list rows already on screen', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  it('are not rendered again by a new timeline event', () => {
    const { item, reads } = counted(event('a', 'action'), 'label');
    check(
      TimelineTab,
      'event b',
      reads,
      { timeline: [item] },
      { timeline: [item, event('b', 'action')] },
    );
  });

  it('are not rendered again by a new request', () => {
    const { item, reads } = counted(request('a'), 'method');
    check(
      NetworkTab,
      '/b',
      reads,
      { network: [item] },
      { network: [item, request('b')] },
    );
  });

  it('are not rendered again by a new tap', () => {
    const { item, reads } = counted(event('a', 'interaction'), 'label');
    check(
      InteractionsTab,
      'event b',
      reads,
      { timeline: [item] },
      { timeline: [item, event('b', 'interaction')] },
    );
  });
});
