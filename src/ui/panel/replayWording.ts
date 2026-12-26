import { formatTime } from '../replay/format';
import type { ReplayMode } from '../replay/useReplay';
import type { ReplayView } from '../replay/view';
import type { SectionKey } from './navigation';

/** How a section reads while the panel replays a moment (Paused or Previous). */
const SECTION_REPLAY: Record<SectionKey, 'asOf' | 'session' | 'live'> = {
  timeline: 'asOf',
  network: 'asOf',
  logs: 'asOf',
  interactions: 'asOf',
  performance: 'asOf',
  screens: 'session',
  push: 'asOf',
  storage: 'live',
  startup: 'session',
  settings: 'live',
};

export interface SavedSession {
  crashed: boolean;
  at: number;
  present: ReplayView['present'];
}

export function replayNote(
  section: SectionKey,
  onSockets: boolean,
  mode: ReplayMode,
  saved: SavedSession | null,
  recorded: boolean,
): string | null {
  if (mode === 'live' || section === 'settings') {
    return null;
  }
  if (section === 'timeline') {
    return mode === 'previous' && saved && !saved.crashed
      ? `This session ends at its last save, ${formatTime(saved.at)}. A native crash or a kill after that is not recorded.`
      : null;
  }
  if (onSockets) {
    if (mode === 'paused') {
      return recorded ? 'Counts are totals up to the pause.' : null;
    }
    return saved?.present.sockets
      ? 'Frames are not saved. Counts are totals for the whole session.'
      : null;
  }
  if (section === 'network') {
    return mode === 'previous'
      ? 'Requests still pending when the session ended were not recorded.'
      : 'Requests still pending at pause are not shown.';
  }
  if (section === 'logs') {
    return mode === 'previous' && saved?.present.logs
      ? 'Only warnings and errors are saved with their text.'
      : null;
  }
  if (section === 'push') {
    return mode === 'previous' && saved?.present.pushes
      ? 'Notifications are saved without title, body and data.'
      : null;
  }
  if (SECTION_REPLAY[section] === 'live') {
    return 'Live data: read from the device now, not from the selected moment.';
  }
  if (SECTION_REPLAY[section] === 'session') {
    if (
      mode === 'previous' &&
      saved &&
      !saved.present[section === 'startup' ? 'startup' : 'screens']
    ) {
      return null;
    }
    if (section === 'startup') {
      return mode === 'previous' ? 'Startup of the previous session.' : null;
    }
    return 'Totals for the whole session, not the selected moment.';
  }
  return null;
}
