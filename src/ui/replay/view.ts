import type { SessionDescriptor } from '../../core/stateAt';
import type { NetworkLogEntry, PerformanceSample } from '../../core/types';

/** What a tab needs to word itself while the panel replays a session. */
export interface ReplayView {
  /** A saved session, as opposed to the live one held at the pause. */
  previous: boolean;
  present: SessionDescriptor['present'];
  /** Entries in the whole session, to tell "none yet" from "none at all". */
  total: { timeline: number; network: number; performance: number };
}

/** The moment being shown. */
export interface ReplayAt {
  t: number;
  /** Requests started by `t` and not finished at it. */
  pending: readonly NetworkLogEntry[];
  sample: PerformanceSample | null;
}
