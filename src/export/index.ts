import type { InspectorSnapshot } from '../core/types';
import type { ParsedSession } from '../modules/persistence';
import { AppInspector } from '../core';

/** Supported serialization formats for an exported snapshot. */
export type ExportFormat = 'json';

/** Build an aggregated snapshot from the controller's live module buffers. */
export function buildSnapshot(): InspectorSnapshot {
  return AppInspector.getSnapshot();
}

/**
 * The same snapshot shape for a saved session; slices the save did not carry
 * come out empty.
 */
export function buildExport(session: ParsedSession): InspectorSnapshot {
  return {
    network: session.network?.slice() ?? [],
    actions: [],
    device: session.device ?? null,
    performance: session.performance?.slice() ?? [],
    renders: [],
    startup: session.startup
      ? { ...session.startup, marks: session.startup.marks.slice() }
      : { marks: [] },
    timeline: session.events.slice(),
    screens: session.screens?.slice() ?? [],
    logs: session.logs?.slice(),
    pushes: session.pushes?.slice(),
    sockets: session.sockets?.slice(),
    exportedAt: Date.now(),
  };
}

/**
 * Serialize the current snapshot to a string. JSON is the only format today.
 * To open the native share sheet with the result, use {@link shareLogs} from
 * `./share`.
 */
export function exportLogs(format: ExportFormat = 'json'): string {
  const snapshot = buildSnapshot();
  switch (format) {
    case 'json':
    default:
      return JSON.stringify(snapshot, null, 2);
  }
}

/** Serialize a saved session the way {@link exportLogs} does the live one. */
export function exportSession(session: ParsedSession): string {
  return JSON.stringify(buildExport(session), null, 2);
}
