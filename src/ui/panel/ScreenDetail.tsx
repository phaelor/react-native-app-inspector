import type { ReactElement } from 'react';
import { Text, View } from 'react-native';
import type { ScreenProblem, ScreenProfile } from '../../core/types';
import { Card } from './Card';
import { DetailRows } from './DetailRows';
import { formatDuration } from './duration';
import { SectionHeader } from './SectionHeader';
import { SectionPage } from './SectionPage';
import { Separator } from './Separator';
import { themed } from './themed';
import { scoreTone, toneColor, type Tone } from './tone';

const useStyles = themed((t) => ({
  scoreCard: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    gap: 6,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginTop: 16,
  },
  score: {
    fontSize: 48,
    lineHeight: 52,
    fontWeight: '700' as const,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums' as const],
  },
  outOf: { flex: 1, color: t.secondary, fontSize: 17 },
  verdict: { fontSize: 15, fontWeight: '600' as const },
  problems: { paddingHorizontal: 16 },
  problem: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 48,
    paddingVertical: 8,
    gap: 12,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  problemText: { flex: 1, color: t.label, fontSize: 16 },
  healthy: {
    color: t.secondary,
    fontSize: 15,
    lineHeight: 20,
    marginTop: 16,
  },
}));

const VERDICTS: Partial<Record<Tone, string>> = {
  good: 'Good',
  warn: 'Needs work',
  bad: 'Poor',
};

export function ScreenDetail({
  profile,
}: {
  profile: ScreenProfile;
}): ReactElement {
  const { styles, theme } = useStyles();
  const { visits, score, problems, render, fps, memory, network } = profile;
  const tone = scoreTone(score);
  const color = toneColor(theme, tone);
  const flagged = (kind: ScreenProblem['kind']): Tone => {
    const found = problems.find((p) => p.kind === kind);
    return !found ? 'secondary' : found.severity === 'error' ? 'bad' : 'warn';
  };
  const load = profile.loadTimeMs ?? profile.firstRenderMs;
  const { interactions } = profile;

  return (
    <SectionPage
      title={profile.screen}
      subtitle={
        visits > 0
          ? `Visited ${visits} time${visits === 1 ? '' : 's'}`
          : undefined
      }
    >
      <Card style={styles.scoreCard}>
        <Text style={[styles.score, { color }]}>{score}</Text>
        <Text style={styles.outOf}>/ 100</Text>
        <Text style={[styles.verdict, { color }]}>{VERDICTS[tone]}</Text>
      </Card>

      {problems.length > 0 ? (
        <>
          <SectionHeader>Why it is slow</SectionHeader>
          <Card style={styles.problems}>
            {problems.map((problem, i) => (
              <View key={`${problem.kind}-${i}`}>
                {i > 0 ? <Separator inset={20} /> : null}
                <View style={styles.problem}>
                  <View
                    style={[
                      styles.dot,
                      {
                        backgroundColor:
                          problem.severity === 'error'
                            ? theme.badText
                            : theme.warnDot,
                      },
                    ]}
                  />
                  <Text style={styles.problemText}>{problem.label}</Text>
                </View>
              </View>
            ))}
          </Card>
        </>
      ) : (
        <Text style={styles.healthy}>
          No problems detected — this screen is healthy.
        </Text>
      )}

      <SectionHeader>Metrics</SectionHeader>
      <DetailRows
        rows={[
          load !== undefined && {
            label: 'Load',
            value: formatDuration(load),
            tone: flagged('load'),
          },
          render.commits > 0 && {
            label: 'Renders',
            value: `${render.commits} · ${render.avgMs} ms average · ${render.worstMs} ms max`,
            tone: flagged('render'),
          },
          fps.average > 0 && {
            label: 'Frame rate',
            value: [
              // No-break spaces keep a number on the line of its noun.
              `${fps.average}\u00a0fps\u00a0average`,
              fps.drops
                ? `${fps.drops}\u00a0drop${fps.drops > 1 ? 's' : ''}`
                : null,
              fps.frozen ? `${fps.frozen}\u00a0frozen` : null,
            ]
              .filter(Boolean)
              .join(' · '),
            tone: flagged('fps'),
          },
          memory.increaseMb !== undefined && {
            label: 'Memory',
            value: `${memory.increaseMb >= 0 ? '+' : ''}${memory.increaseMb} MB`,
            tone: flagged('memory'),
          },
          {
            label: 'Network',
            value: `${network.requests} request${network.requests === 1 ? '' : 's'}${network.slowRequests ? ` · ${network.slowRequests} slow` : ''}`,
            tone: flagged('network'),
          },
          interactions.count > 0 && {
            label: 'Taps',
            value: `${interactions.count} · ${formatDuration(interactions.worstMs)} worst`,
            tone: flagged('interaction'),
          },
        ]}
      />
    </SectionPage>
  );
}
