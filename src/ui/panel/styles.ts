import { Platform, StyleSheet } from 'react-native';
import { useTheme } from '../theme';
import type { Theme } from '../theme';

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** Build the inspector stylesheet for a given theme. */
export function makePanelStyles(t: Theme) {
  return StyleSheet.create({
    // Live summary strip — glanceable, always visible.
    status: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 8,
      gap: 18,
    },
    statusItem: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 5,
    },
    statusValue: {
      fontSize: 15,
      fontWeight: '700',
      color: t.text,
      fontVariant: ['tabular-nums'],
    },
    statusLabel: {
      fontSize: 10,
      fontWeight: '600',
      color: t.muted,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },

    // Body
    body: {
      paddingHorizontal: 14,
    },
    bodyInner: {
      paddingVertical: 10,
    },
    sectionTitle: {
      color: t.muted,
      fontSize: 10,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.6,
      marginTop: 10,
      marginBottom: 4,
    },

    // Label / value row
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 6,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.divider,
    },
    rowLabel: {
      color: t.muted,
      fontSize: 13,
      marginRight: 12,
    },
    rowValue: {
      color: t.text,
      fontSize: 13,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
      // A long value (a URL) wraps in the space left over instead of
      // overflowing across the label.
      flexShrink: 1,
      textAlign: 'right',
    },
    empty: {
      color: t.muted,
      fontSize: 13,
      paddingVertical: 10,
      lineHeight: 18,
    },

    // Correlation banner
    cause: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      backgroundColor: t.badSoft,
      borderRadius: 10,
      padding: 9,
      marginBottom: 8,
    },
    causeIcon: {
      width: 16,
      height: 16,
      borderRadius: 8,
      backgroundColor: t.bad,
      alignItems: 'center',
      justifyContent: 'center',
    },
    causeIconText: {
      color: '#ffffff',
      fontSize: 10,
      fontWeight: '800',
    },
    causeText: {
      flex: 1,
      color: t.bad,
      fontSize: 12,
      lineHeight: 16,
    },

    // Timeline event row
    eventRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 7,
    },
    dot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      marginRight: 9,
    },
    eventTime: {
      color: t.muted,
      fontSize: 11,
      minWidth: 46,
      paddingRight: 6,
      fontVariant: ['tabular-nums'],
    },
    tagChip: {
      backgroundColor: t.accentSoft,
      borderRadius: 6,
      paddingVertical: 2,
      paddingHorizontal: 6,
      minWidth: 40,
      alignItems: 'center',
      marginRight: 9,
    },
    tagText: {
      color: t.accent,
      fontSize: 9,
      fontWeight: '800',
      letterSpacing: 0.3,
    },
    eventLabel: {
      color: t.text,
      fontSize: 13,
      flex: 1,
    },
    eventMeta: {
      color: t.muted,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
      marginLeft: 8,
    },

    // Filter chips
    filterRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginBottom: 8,
    },
    chip: {
      paddingVertical: 4,
      paddingHorizontal: 12,
      borderRadius: 14,
      backgroundColor: t.surface,
    },
    chipActive: {
      backgroundColor: t.accent,
    },
    chipText: {
      color: t.muted,
      fontSize: 11,
      fontWeight: '600',
    },
    chipTextActive: {
      color: t.accentText,
    },

    // Screen report row
    screenRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 7,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.divider,
    },
    screenName: {
      color: t.text,
      fontSize: 13,
      fontWeight: '600',
      flex: 1,
    },
    screenMeta: {
      color: t.muted,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    badge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      marginLeft: 8,
    },
    badgeText: {
      fontSize: 10,
      fontWeight: '700',
    },
    screenScore: {
      fontSize: 15,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
      width: 32,
      textAlign: 'right',
      marginLeft: 8,
    },
    scoreHeadline: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 6,
      paddingVertical: 6,
    },
    scoreBig: {
      fontSize: 30,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    scoreOutOf: {
      fontSize: 13,
      color: t.muted,
    },
    problemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 5,
      gap: 9,
    },
    problemText: {
      color: t.text,
      fontSize: 12,
      flex: 1,
    },

    // Detail back link
    back: {
      paddingVertical: 6,
    },
    backText: {
      color: t.accent,
      fontSize: 12,
      fontWeight: '600',
    },

    // Full-screen modal
    fullscreen: {
      flex: 1,
      backgroundColor: t.bg,
    },
    bodyFill: {
      flex: 1,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 6,
    },
    title: {
      color: t.text,
      fontSize: 24,
      fontWeight: '800',
      letterSpacing: -0.4,
    },
    headerLeft: {
      flex: 1,
    },
    headerBtn: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerBtnText: {
      color: t.accent,
      fontSize: 14,
      fontWeight: '700',
    },

    // Live status card
    statusCard: {
      backgroundColor: t.surface,
      borderRadius: 14,
      marginHorizontal: 16,
      marginBottom: 10,
    },

    // Mode caption under the title while paused or viewing a saved session
    modeCaption: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 2,
    },
    modeCaptionDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      marginRight: 6,
      backgroundColor: t.warn,
    },
    modeCaptionText: {
      color: t.text,
      fontSize: 11,
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    headerPrimaryBtn: {
      minHeight: 32,
      paddingHorizontal: 12,
      marginRight: 4,
      borderRadius: 16,
      backgroundColor: t.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerPrimaryBtnText: {
      color: t.accentText,
      fontSize: 14,
      fontWeight: '700',
    },

    // Banner offering the previous session after a crash
    crashBanner: {
      minHeight: 44,
      alignItems: 'center',
    },
    crashBannerText: {
      flex: 1,
      color: t.text,
      fontSize: 12,
      lineHeight: 16,
    },
    crashBannerAction: {
      color: t.text,
      fontSize: 12,
      fontWeight: '700',
    },

    // One-line note under the header about what a tab shows while replaying
    replayNote: {
      color: t.muted,
      fontSize: 12,
      lineHeight: 16,
      paddingVertical: 8,
    },

    // Settings rows
    settingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 48,
      paddingVertical: 6,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.divider,
    },
    settingLabel: {
      color: t.text,
      fontSize: 14,
      fontWeight: '600',
      flex: 1,
    },
    settingValue: {
      color: t.muted,
      fontSize: 13,
      fontWeight: '600',
    },

    // Pill tab bar
    tabsRow: {
      paddingHorizontal: 16,
      paddingBottom: 10,
    },
    tabOverflow: {
      position: 'absolute',
      top: 0,
      bottom: 10,
      width: 28,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.bg,
    },
    tabOverflowStart: {
      left: 8,
    },
    tabOverflowEnd: {
      right: 8,
    },
    tabOverflowText: {
      color: t.text,
      fontSize: 22,
      fontWeight: '700',
    },
    tabPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 38,
      borderRadius: 19,
      backgroundColor: t.surface,
      paddingHorizontal: 15,
      marginRight: 8,
      justifyContent: 'center',
    },
    tabPillActive: {
      backgroundColor: t.accent,
    },
    tabPillText: {
      color: t.muted,
      fontSize: 13,
      fontWeight: '600',
    },
    tabPillTextActive: {
      color: t.accentText,
    },
    tabCount: {
      backgroundColor: t.bad,
      borderRadius: 9,
      minWidth: 18,
      minHeight: 18,
      paddingHorizontal: 5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tabCountText: {
      color: '#ffffff',
      fontSize: 10,
      fontWeight: '800',
    },

    // Search field
    search: {
      backgroundColor: t.surface,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      color: t.text,
      fontSize: 13,
      marginBottom: 8,
    },

    // Perf sparklines
    chartRow: {
      backgroundColor: t.surface,
      borderRadius: 12,
      padding: 12,
      marginBottom: 10,
    },
    chartHead: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      marginBottom: 4,
    },
    chartLabel: {
      color: t.muted,
      fontSize: 10,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    chartValue: {
      color: t.text,
      fontSize: 13,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },

    // Network rows
    netRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 10,
      gap: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.divider,
    },
    methodChip: {
      backgroundColor: t.accentSoft,
      borderRadius: 6,
      paddingVertical: 2,
      paddingHorizontal: 6,
      minWidth: 48,
      alignItems: 'center',
    },
    methodText: {
      color: t.accent,
      fontSize: 9,
      fontWeight: '800',
      letterSpacing: 0.3,
    },
    netUrlCol: {
      flex: 1,
    },
    netUrl: {
      color: t.text,
      fontSize: 13,
    },
    netHost: {
      color: t.muted,
      fontSize: 11,
      marginTop: 2,
    },
    netMeta: {
      color: t.muted,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    netStatus: {
      fontSize: 11,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      minWidth: 30,
      textAlign: 'right',
    },
    copyBtn: {
      alignSelf: 'flex-start',
      backgroundColor: t.accentSoft,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 7,
      marginBottom: 8,
    },
    copyBtnText: {
      color: t.accent,
      fontSize: 12,
      fontWeight: '700',
    },
    codeBlock: {
      backgroundColor: t.surface,
      borderRadius: 8,
      padding: 8,
      marginTop: 4,
      marginBottom: 8,
    },
    codeText: {
      color: t.muted,
      fontSize: 11,
      fontFamily: MONO,
      lineHeight: 15,
    },

    // Storage tab
    storageRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 9,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.divider,
    },
    storageKey: {
      color: t.text,
      fontSize: 13,
      fontWeight: '600',
    },
    storagePreview: {
      color: t.muted,
      fontSize: 11,
      fontFamily: MONO,
      marginTop: 2,
    },
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
    },
    inlineDanger: {
      color: t.bad,
      fontSize: 12,
      fontWeight: '700',
    },
    actionsRow: {
      flexDirection: 'row',
      gap: 8,
    },
    dangerBtn: {
      alignSelf: 'flex-start',
      backgroundColor: t.badSoft,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 7,
      marginBottom: 8,
    },
    dangerBtnText: {
      color: t.bad,
      fontSize: 12,
      fontWeight: '700',
    },
    primaryBtn: {
      alignSelf: 'flex-start',
      backgroundColor: t.accent,
      borderRadius: 8,
      paddingHorizontal: 14,
      paddingVertical: 7,
      marginBottom: 8,
    },
    primaryBtnText: {
      color: t.accentText,
      fontSize: 12,
      fontWeight: '700',
    },
    neutralBtn: {
      alignSelf: 'flex-start',
      backgroundColor: t.surface,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 7,
      marginBottom: 8,
    },
    neutralBtnText: {
      color: t.muted,
      fontSize: 12,
      fontWeight: '700',
    },
    // Logs tab
    logRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.divider,
    },
    logTime: {
      color: t.muted,
      fontSize: 11,
      minWidth: 54,
      paddingTop: 2,
      fontVariant: ['tabular-nums'],
    },
    levelChip: {
      borderRadius: 6,
      paddingVertical: 2,
      paddingHorizontal: 6,
      minWidth: 46,
      alignItems: 'center',
      marginTop: 1,
    },
    levelChipText: {
      fontSize: 9,
      fontWeight: '800',
      letterSpacing: 0.3,
    },
    logMessage: {
      flex: 1,
      color: t.text,
      fontSize: 12,
      lineHeight: 16,
    },
    // Push tab rows
    pushMain: {
      flex: 1,
      gap: 4,
    },
    pushTitle: {
      color: t.text,
      fontSize: 12,
      lineHeight: 16,
    },
    pushChips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    logsToolbar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
      marginBottom: 8,
    },
    newPill: {
      position: 'absolute',
      top: 8,
      alignSelf: 'center',
      backgroundColor: t.accent,
      borderRadius: 14,
      paddingVertical: 6,
      paddingHorizontal: 14,
    },
    newPillText: {
      color: t.accentText,
      fontSize: 12,
      fontWeight: '700',
    },

    // Network segments and sockets
    segmentRow: {
      flexDirection: 'row',
      backgroundColor: t.surface,
      borderRadius: 10,
      padding: 2,
      marginBottom: 4,
    },
    segment: {
      flex: 1,
      minHeight: 32,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    segmentActive: {
      backgroundColor: t.accentSoft,
    },
    segmentText: {
      color: t.muted,
      fontSize: 12,
      fontWeight: '600',
    },
    segmentTextActive: {
      color: t.accent,
    },
    socketState: {
      fontSize: 11,
      fontWeight: '700',
      minWidth: 46,
    },
    frameDirection: {
      color: t.muted,
      fontSize: 11,
      fontWeight: '700',
      minWidth: 72,
      paddingTop: 2,
    },
    frameGap: {
      color: t.muted,
      fontSize: 11,
      textAlign: 'center',
      paddingVertical: 6,
    },
    valueEditor: {
      backgroundColor: t.surface,
      borderRadius: 8,
      padding: 10,
      marginTop: 4,
      marginBottom: 8,
      color: t.text,
      fontSize: 11,
      fontFamily: MONO,
      lineHeight: 15,
      minHeight: 120,
      textAlignVertical: 'top',
    },

    // Replay card
    replayCard: {
      paddingBottom: 4,
    },
    replayDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: t.divider,
      marginHorizontal: 14,
    },
    replayPrimary: {
      color: t.text,
      fontSize: 15,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      paddingHorizontal: 14,
      paddingTop: 8,
    },
    replaySecondary: {
      color: t.muted,
      fontSize: 12,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
      paddingHorizontal: 14,
      marginTop: 1,
    },
    replayRow: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 44,
      paddingHorizontal: 4,
      marginTop: 2,
      direction: 'ltr',
    },
    replayStep: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    replayStepText: {
      color: t.accent,
      fontSize: 22,
      fontWeight: '600',
    },
    replayStepTextOff: {
      color: t.faint,
    },
    replayTrack: {
      flex: 1,
      height: 44,
    },
    replayRail: {
      position: 'absolute',
      top: 27,
      backgroundColor: t.muted,
      borderRadius: 2,
    },
    replayStem: {
      position: 'absolute',
      top: 9,
      width: 2,
      height: 26,
      backgroundColor: t.accent,
    },
    replayKnob: {
      position: 'absolute',
      backgroundColor: t.accent,
    },
    replayTickProblem: {
      position: 'absolute',
      top: 14,
      width: 2,
      height: 12,
      backgroundColor: t.bad,
    },
    replayTickCrash: {
      position: 'absolute',
      top: 10,
      width: 4,
      height: 16,
      backgroundColor: t.bad,
    },
    replayTickScreen: {
      position: 'absolute',
      top: 33,
      width: 2,
      height: 6,
      backgroundColor: t.muted,
    },
    replayEmpty: {
      height: 44,
      marginTop: 2,
      paddingHorizontal: 14,
      justifyContent: 'center',
    },
    replayEmptyText: {
      color: t.muted,
      fontSize: 12,
      fontWeight: '600',
    },
  });
}

export type PanelStyles = ReturnType<typeof makePanelStyles>;

/** One stylesheet per theme, shared across every component instance. */
const styleCache = new Map<Theme, PanelStyles>();

export function panelStylesFor(theme: Theme): PanelStyles {
  let styles = styleCache.get(theme);
  if (!styles) {
    styles = makePanelStyles(theme);
    styleCache.set(theme, styles);
  }
  return styles;
}

/** Themed panel styles + the resolved theme. */
export function usePanelStyles(): { styles: PanelStyles; theme: Theme } {
  const theme = useTheme();
  return { styles: panelStylesFor(theme), theme };
}
