import { createContext, useContext } from 'react';

export type SectionKey =
  | 'timeline'
  | 'network'
  | 'logs'
  | 'interactions'
  | 'performance'
  | 'screens'
  | 'push'
  | 'storage'
  | 'startup'
  | 'settings';

export interface InspectorNavigation {
  /**
   * Show a request's detail above the current one. Does nothing when the
   * entry is no longer in the view.
   */
  openRequest: (networkEntryId: string) => void;
}

export const NavigationContext = createContext<InspectorNavigation>({
  openRequest: () => undefined,
});

export function useInspectorNavigation(): InspectorNavigation {
  return useContext(NavigationContext);
}
