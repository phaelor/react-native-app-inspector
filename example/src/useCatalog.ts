import {useCallback, useEffect, useRef, useState} from 'react';
import {fetchProducts} from './api';
import type {ProductQuery, ProductSummary} from './api';

type Mode = 'reset' | 'refresh' | 'more';

export interface CatalogState {
  items: ProductSummary[];
  total: number;
  phase: 'loading' | 'refreshing' | 'loadingMore' | 'ready' | 'error';
  /** Which load failed; `items` are kept so the list stays usable. */
  failed: Mode | null;
}

const PHASE: Record<Mode, CatalogState['phase']> = {
  reset: 'loading',
  refresh: 'refreshing',
  more: 'loadingMore',
};

function appendUnique(
  current: ProductSummary[],
  incoming: ProductSummary[],
): ProductSummary[] {
  const seen = new Set(current.map(item => item.id));
  return current.concat(incoming.filter(item => !seen.has(item.id)));
}

export interface Catalog extends CatalogState {
  refresh: () => void;
  loadMore: () => void;
  retry: () => void;
}

export function useCatalog({search, category}: ProductQuery): Catalog {
  const [state, setState] = useState<CatalogState>({
    items: [],
    total: 0,
    phase: 'loading',
    failed: null,
  });
  const request = useRef<AbortController | null>(null);

  const load = useCallback(
    (mode: Mode, skip: number) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setState(prev => ({
        items: mode === 'reset' ? [] : prev.items,
        total: mode === 'reset' ? 0 : prev.total,
        phase: PHASE[mode],
        failed: null,
      }));
      fetchProducts({search, category}, skip, controller.signal).then(
        page => {
          if (controller.signal.aborted) {
            return;
          }
          setState(prev => {
            const items =
              mode === 'more'
                ? appendUnique(prev.items, page.items)
                : page.items;
            // A page that adds nothing means the end, whatever `total` says.
            const exhausted =
              mode === 'more' && items.length === prev.items.length;
            return {
              items,
              total: exhausted ? items.length : page.total,
              phase: 'ready',
              failed: null,
            };
          });
        },
        () => {
          if (controller.signal.aborted) {
            return;
          }
          setState(prev => ({...prev, phase: 'error', failed: mode}));
        },
      );
    },
    [search, category],
  );

  useEffect(() => {
    load('reset', 0);
    return () => request.current?.abort();
  }, [load]);

  const {phase, failed, items, total} = state;
  const loaded = items.length;

  const refresh = useCallback(() => load('refresh', 0), [load]);

  const loadMore = useCallback(() => {
    if (phase === 'ready' && loaded > 0 && loaded < total) {
      load('more', loaded);
    }
  }, [load, phase, loaded, total]);

  const retry = useCallback(() => {
    if (failed === 'more') {
      load('more', loaded);
    } else if (failed) {
      load(loaded > 0 ? 'refresh' : 'reset', 0);
    }
  }, [load, failed, loaded]);

  return {...state, refresh, loadMore, retry};
}
