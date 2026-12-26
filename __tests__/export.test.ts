import { buildExport, buildSnapshot, exportSession } from '../src/export';
import { AppInspector } from '../src/core';
import {
  parseSession,
  serializeSession,
} from '../src/modules/persistence/format';

const META = { savedAt: 5000, reason: 'fatal' } as const;

function parsed(patch: Parameters<typeof serializeSession>[0]) {
  const session = parseSession(serializeSession(patch, META));
  if (!session) {
    throw new Error('session did not parse');
  }
  return session;
}

const event = {
  id: 'e1',
  type: 'lifecycle',
  label: 'launch',
  timestamp: 1000,
  sinceStartMs: 0,
  severity: 'info',
} as const;

describe('buildExport', () => {
  beforeEach(() => {
    AppInspector.configure();
    AppInspector.clear();
  });

  it('gives a timeline-only save every section, empty', () => {
    const snapshot = buildExport(
      parsed({ session: 's', startedAt: 900, events: [event] }),
    );
    expect(snapshot).toEqual({
      network: [],
      actions: [],
      device: null,
      performance: [],
      renders: [],
      startup: { marks: [] },
      timeline: [event],
      screens: [],
      exportedAt: expect.any(Number),
    });
  });

  it('carries the saved slices and has the shape of the live snapshot', () => {
    const request = {
      id: 'n1',
      method: 'GET',
      url: 'https://api.example.com/a',
      startedAt: 1100,
      durationMs: 40,
      status: 200,
    };
    const startup = {
      startedAt: 800,
      timeToInteractiveMs: 420,
      marks: [{ name: 'app-ready', at: 1200, sinceStartMs: 400 }],
    };
    const snapshot = buildExport(
      parsed({
        session: 's',
        startedAt: 900,
        events: [event],
        network: [request],
        startup,
      }),
    );
    expect(snapshot.network).toEqual([request]);
    expect(snapshot.startup).toEqual(startup);
    expect(Object.keys(snapshot).sort()).toEqual(
      Object.keys(buildSnapshot()).sort(),
    );
  });

  it('does not alias the parsed session lists', () => {
    const session = parsed({ session: 's', startedAt: 900, events: [event] });
    const snapshot = buildExport(session);
    snapshot.timeline.pop();
    expect(session.events).toHaveLength(1);
  });

  it('serialises to valid JSON without touching the live buffers', () => {
    const session = parsed({ session: 's', startedAt: 900, events: [event] });
    const json = exportSession(session);
    expect(JSON.parse(json).timeline).toEqual([event]);
    expect(AppInspector.getStore().getState().timeline).toEqual([]);
  });
});
