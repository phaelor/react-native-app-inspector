import { memo, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { AppInspector } from '../../core';
import type { InspectorState } from '../../core';
import { plural } from '../../core/plural';
import { formatTime } from '../replay/format';
import type { Replay, ReplayMode } from '../replay/useReplay';
import { markInspectorUiRender } from '../uiRenderMark';
import { Card } from './Card';
import { CardRow } from './CardRow';
import { LineIcon } from './LineIcon';
import { LivePill } from './LivePill';
import { NavBar } from './NavBar';
import type { SectionKey } from './navigation';
import type { SavedSession } from './replayWording';
import { HUB_GROUPS, SECTION_ICONS, SECTION_TITLES } from './sections';
import { Separator } from './Separator';
import { SessionClock } from './SessionClock';
import { StatCard, type Stat } from './StatCard';
import { themed } from './themed';
import { fpsTone, scoreTone, type Tone } from './tone';
import { useHubSummary, type HubSummary } from './useHubSummary';

const useStyles = themed((t) => ({
  fill: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 32 },
  title: {
    color: t.label,
    fontSize: 34,
    lineHeight: 41,
    fontWeight: '700' as const,
    letterSpacing: -0.4,
    marginTop: 4,
  },
  stats: { marginTop: 16 },
  group: { marginTop: 20 },
  banner: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  bannerDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: t.badText,
  },
  bannerText: { flex: 1, color: t.label, fontSize: 15 },
  bannerAction: { color: t.link, fontSize: 15, fontWeight: '600' as const },
  previous: { marginTop: 16 },
  share: {
    width: 44,
    height: 44,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
}));

interface RowValue {
  value?: string;
  tone?: Tone;
}

function rowValue(
  section: SectionKey,
  s: HubSummary,
  keys: number | null,
): RowValue {
  switch (section) {
    case 'timeline':
      return s.errors > 0
        ? { value: plural(s.errors, 'error'), tone: 'bad' }
        : {};
    case 'network':
      return s.failed > 0 ? { value: `${s.failed} failed`, tone: 'bad' } : {};
    case 'logs':
      return s.logProblems > 0
        ? { value: plural(s.logProblems, 'problem'), tone: 'bad' }
        : {};
    case 'interactions':
      return s.tapMs !== undefined ? { value: `${s.tapMs} ms avg` } : {};
    case 'push':
      return s.pushes > 0 ? { value: String(s.pushes) } : {};
    case 'performance':
      // Only a problem is coloured; a healthy rate stays quiet.
      return s.fps !== undefined
        ? {
            value: `${s.fps} fps avg`,
            tone: fpsTone(s.fps) === 'good' ? 'secondary' : fpsTone(s.fps),
          }
        : {};
    case 'screens':
      return s.worstScreen !== undefined && s.worstScore !== undefined
        ? {
            value: `${s.worstScreen} ${s.worstScore}`,
            tone: scoreTone(s.worstScore),
          }
        : {};
    case 'startup':
      return s.tti !== undefined
        ? {
            value:
              s.tti >= 1000 ? `${(s.tti / 1000).toFixed(2)} s` : `${s.tti} ms`,
          }
        : {};
    case 'storage':
      return keys !== null ? { value: plural(keys, 'key') } : {};
    default:
      return {};
  }
}

const HubRow = memo(function HubRow({
  section,
  value,
  tone,
  onOpen,
}: {
  section: SectionKey;
  value?: string;
  tone?: Tone;
  onOpen: (section: SectionKey) => void;
}): ReactElement {
  const { theme } = useStyles();
  return (
    <CardRow
      testID={`inspector-hub-${section}`}
      icon={<LineIcon name={SECTION_ICONS[section]} color={theme.label} />}
      title={SECTION_TITLES[section]}
      value={value}
      valueTone={tone}
      chevron
      onPress={() => onOpen(section)}
    />
  );
});

/** Keys across the connected stores, read once per opening of the hub. */
function useKeyCount(live: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);
  const unread = count === null;
  useEffect(() => {
    const storages = AppInspector.getStorages();
    if (!live || !unread || storages.length === 0) {
      return undefined;
    }
    let alive = true;
    // A host adapter may also throw synchronously.
    Promise.all(
      storages.map((s) => Promise.resolve().then(() => s.getAllKeys())),
    ).then(
      (lists) => {
        if (alive) {
          setCount(lists.reduce((sum, keys) => sum + keys.length, 0));
        }
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [live, unread]);
  return live ? count : null;
}

const stats = (s: HubSummary): Stat[] => {
  const fps = (n: number | undefined): string =>
    n === undefined ? '—' : String(n);
  return [
    { label: 'UI fps', value: fps(s.uiFps), tone: fpsTone(s.uiFps ?? 0) },
    { label: 'JS fps', value: fps(s.jsFps), tone: fpsTone(s.jsFps ?? 0) },
    {
      label: 'CPU',
      value: fps(s.cpu),
      unit: s.cpu === undefined ? undefined : '%',
    },
    { label: 'MB', value: fps(s.mb) },
  ].map((stat) =>
    stat.value === '—' ? { ...stat, tone: 'secondary' as const } : stat,
  );
};

export interface HubProps {
  mode: ReplayMode;
  replay: Replay | null;
  replayState: InspectorState | null;
  saved: SavedSession | null;
  /** The crash of the previous session is still unseen. */
  showBanner: boolean;
  /** A previous session can be opened from here. */
  showPrevious: boolean;
  onOpen: (section: SectionKey) => void;
  onOpenPrevious: () => void;
  onTogglePause: () => void;
  onShare: () => void;
  onClose: () => void;
}

/** The first screen: health at a glance and the way into every section. */
export const Hub = memo(function Hub({
  mode,
  replay,
  replayState,
  saved,
  showBanner,
  showPrevious,
  onOpen,
  onOpenPrevious,
  onTogglePause,
  onShare,
  onClose,
}: HubProps): ReactElement {
  markInspectorUiRender();
  const { styles, theme } = useStyles();
  const summary = useHubSummary(replayState, replay);
  const keys = useKeyCount(mode === 'live');
  return (
    <View style={styles.fill}>
      <NavBar
        leading={<LivePill mode={mode} onPress={onTogglePause} />}
        trailing={
          <Pressable
            testID="inspector-hub-share"
            accessibilityRole="button"
            accessibilityLabel={
              mode === 'previous'
                ? 'Share previous session'
                : 'Share inspector session'
            }
            onPress={onShare}
            style={styles.share}
          >
            <LineIcon name="share" color={theme.link} size={22} />
          </Pressable>
        }
        action={{ label: 'Done', onPress: onClose, strong: true }}
      />
      <ScrollView testID="inspector-hub" contentContainerStyle={styles.content}>
        <Text
          accessibilityRole="header"
          style={styles.title}
          maxFontSizeMultiplier={1.4}
        >
          Inspector
        </Text>
        <SessionClock
          start={
            replay
              ? replay.source.descriptor.t0
              : AppInspector.getTimeline().getStartedAt()
          }
          end={replay?.t}
          screen={summary.screen}
        />
        {showBanner && saved ? (
          <Card style={styles.previous}>
            <Pressable
              testID="inspector-crash-banner"
              accessibilityRole="button"
              accessibilityLabel={`Previous session crashed at ${formatTime(saved.at)}. Open it.`}
              onPress={onOpenPrevious}
              style={styles.banner}
            >
              <View style={styles.bannerDot} />
              <Text style={styles.bannerText}>
                {`Previous session crashed at ${formatTime(saved.at)}.`}
              </Text>
              <Text style={styles.bannerAction}>Open</Text>
            </Pressable>
          </Card>
        ) : null}
        {showPrevious && saved ? (
          <Card style={styles.previous}>
            <CardRow
              testID="inspector-hub-previous-row"
              title="Open previous session"
              value={`${saved.crashed ? 'Crashed' : 'Saved'} · ${formatTime(saved.at)}`}
              valueTone={saved.crashed ? 'bad' : 'secondary'}
              chevron
              onPress={onOpenPrevious}
            />
          </Card>
        ) : null}
        <View style={styles.stats}>
          <StatCard large items={stats(summary)} />
        </View>
        {HUB_GROUPS.map((group) => (
          <Card key={group[0]} style={styles.group}>
            {group.map((section, i) => (
              <View key={section}>
                {i > 0 ? <Separator inset={56} /> : null}
                <HubRow
                  section={section}
                  {...rowValue(section, summary, keys)}
                  onOpen={onOpen}
                />
              </View>
            ))}
          </Card>
        ))}
      </ScrollView>
    </View>
  );
});
