import { useState } from 'react';
import type { ReactElement } from 'react';
import { View } from 'react-native';
import { AppInspector } from '../../core';
import type { PreviousSessionStatus } from '../../modules/persistence';
import { setAppearance, useAppearance, type Appearance } from '../appearance';
import { formatTime } from '../replay/format';
import type { ReplayMode } from '../replay/useReplay';
import { useHasThemeOverride } from '../theme';
import { markInspectorUiRender } from '../uiRenderMark';
import { Card } from './Card';
import { CardRow } from './CardRow';
import { Footnote } from './Footnote';
import { LineIcon } from './LineIcon';
import { SectionHeader } from './SectionHeader';
import { SegmentSwitch } from './SegmentSwitch';
import { Separator } from './Separator';
import { themed } from './themed';
import { Toggle } from './Toggle';

const useStyles = themed(() => ({
  // Cards at 16 pt, as on the other screens (the section body gives 14).
  page: { marginHorizontal: 2 },
  gap: { marginTop: 20 },
  inner: { paddingHorizontal: 14 },
}));

const APPEARANCES: ReadonlyArray<{ key: Appearance; label: string }> = [
  { key: 'system', label: 'System' },
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
];

interface PreviousRow {
  label: string;
  value: string;
  crashed?: boolean;
  onPress?: () => void;
}

function previousRowFor(
  status: PreviousSessionStatus,
  mode: ReplayMode,
  saved: { crashed: boolean; at: number } | null,
  open: () => void,
): PreviousRow {
  if (mode === 'previous') {
    return { label: 'Previous session', value: 'Viewing' };
  }
  if (status === 'ready' && saved) {
    return {
      label: 'Open previous session',
      value: `${saved.crashed ? 'Crashed' : 'Saved'} · ${formatTime(saved.at)}`,
      crashed: saved.crashed,
      onPress: open,
    };
  }
  const value: Record<PreviousSessionStatus, string> = {
    loading: 'Loading…',
    none: 'None',
    unreadable: 'Unreadable',
    off: 'Off · no storage',
    ready: 'None',
  };
  return { label: 'Previous session', value: value[status] };
}

export interface SettingsProps {
  mode: ReplayMode;
  previousStatus: PreviousSessionStatus;
  saved: { crashed: boolean; at: number } | null;
  onOpenPrevious: () => void;
  onTogglePause: () => void;
  onClear: () => void;
  onShare: () => void;
  badgeVisible: boolean;
  onToggleBadge?: () => void;
}

/** Session actions and how the inspector looks. */
export function Settings({
  mode,
  previousStatus,
  saved,
  onOpenPrevious,
  onTogglePause,
  onClear,
  onShare,
  badgeVisible,
  onToggleBadge,
}: SettingsProps): ReactElement {
  markInspectorUiRender();
  const { styles, theme } = useStyles();
  const appearance = useAppearance();
  const hostTheme = useHasThemeOverride();
  const [choosing, setChoosing] = useState(false);
  const previous = mode === 'previous';
  const row = previousRowFor(previousStatus, mode, saved, onOpenPrevious);
  const share = previous ? 'Share previous session' : 'Share inspector session';
  return (
    <View style={styles.page}>
      <SectionHeader>Session</SectionHeader>
      <Card>
        <CardRow
          title="Live updates"
          right={
            <Toggle
              testID="inspector-live-switch"
              accessibilityLabel="Live updates"
              value={mode === 'live'}
              onValueChange={onTogglePause}
            />
          }
        />
        <Separator inset={14} />
        <CardRow
          testID="inspector-previous-session-row"
          title={row.label}
          value={row.value}
          valueTone={row.crashed ? 'bad' : 'secondary'}
          chevron={Boolean(row.onPress)}
          disabled={!row.onPress}
          onPress={row.onPress}
        />
        <Separator inset={14} />
        <CardRow
          title={previous ? 'Share previous session' : 'Share session'}
          accessibilityLabel={share}
          right={<LineIcon name="share" color={theme.link} />}
          onPress={onShare}
        />
      </Card>
      <Footnote>
        Turn live updates off to freeze the data while you read it.
      </Footnote>

      <Card style={styles.gap}>
        <CardRow
          testID="inspector-clear-session"
          title="Clear session"
          titleTone={previous ? 'secondary' : 'bad'}
          centered={!previous}
          value={previous ? 'Live session only' : undefined}
          disabled={previous}
          onPress={onClear}
        />
      </Card>
      <Footnote>Removes all captured events, requests and samples.</Footnote>
      {AppInspector.socketCaptureUnavailable() ? (
        <Footnote>
          WebSocket traffic is not recorded: this app's WebSocket cannot be
          observed.
        </Footnote>
      ) : null}

      {onToggleBadge || !hostTheme ? (
        <>
          <SectionHeader>Display</SectionHeader>
          <Card>
            {onToggleBadge ? (
              <CardRow
                title="Floating badge"
                right={
                  <Toggle
                    accessibilityLabel="Toggle floating badge"
                    value={badgeVisible}
                    onValueChange={onToggleBadge}
                  />
                }
              />
            ) : null}
            {onToggleBadge && !hostTheme ? <Separator inset={14} /> : null}
            {!hostTheme ? (
              <>
                <CardRow
                  testID="inspector-appearance"
                  title="Appearance"
                  value={APPEARANCES.find((a) => a.key === appearance)?.label}
                  chevron
                  onPress={() => setChoosing((v) => !v)}
                />
                {choosing ? (
                  <View style={styles.inner}>
                    <SegmentSwitch
                      testID="inspector-appearance"
                      segments={APPEARANCES}
                      value={appearance}
                      onChange={setAppearance}
                    />
                  </View>
                ) : null}
              </>
            ) : null}
          </Card>
          {onToggleBadge ? (
            <Footnote>
              The badge shows frame rate, CPU and memory on top of your app.
            </Footnote>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
