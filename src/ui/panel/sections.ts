import type { SectionKey } from './navigation';
import type { IconName } from './LineIcon';

export const SECTION_TITLES: Record<SectionKey, string> = {
  timeline: 'Timeline',
  network: 'Network',
  logs: 'Logs',
  interactions: 'Taps',
  performance: 'Performance',
  screens: 'Screens',
  push: 'Push',
  storage: 'Storage',
  startup: 'Startup',
  settings: 'Settings',
};

export const SECTION_ICONS: Record<SectionKey, IconName> = {
  timeline: 'timeline',
  network: 'network',
  logs: 'logs',
  interactions: 'taps',
  performance: 'performance',
  screens: 'screens',
  push: 'push',
  storage: 'storage',
  startup: 'startup',
  settings: 'settings',
};

export const HUB_GROUPS: ReadonlyArray<readonly SectionKey[]> = [
  ['timeline', 'network', 'logs', 'interactions', 'push'],
  ['performance', 'screens', 'startup'],
  ['storage', 'settings'],
];
