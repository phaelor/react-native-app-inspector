import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentRef, ReactElement } from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { markQuiet } from '../../core/quiet';
import {
  stateAt,
  type ReplayMarks,
  type ReplayState,
} from '../../core/stateAt';
import {
  DRAG_THRESHOLD,
  RAIL_INSET,
  bucketTicks,
  snapToMark,
  stepTarget,
  tToX,
  xToT,
  type Range,
} from '../replay/math';
import {
  primaryReadout,
  sampleReadout,
  secondaryReadout,
  spokenReadout,
} from '../replay/format';
import type { Replay } from '../replay/useReplay';
import { announce } from '../announce';
import { markInspectorUiRender } from '../uiRenderMark';
import { themed } from './themed';

/** The modal hears of a moving cursor at most this often. */
const COMMIT_EVERY_MS = 100;
// Rebuilding the tabs for a new cursor can cost a few slow frames; the
// problem hooks leave them alone this long.
const QUIET_MS = 1500;
const KNOB = 14;
const KNOB_TOUCHED = 18;
const KNOB_TOP = 9;

const useStyles = themed((t) => ({
  replayCard: {
    borderRadius: 16,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingBottom: 4,
  },
  onGrouped: { backgroundColor: t.card },
  onList: { backgroundColor: t.cardOnList },
  replayPrimary: {
    color: t.label,
    fontSize: 15,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
    paddingHorizontal: 14,
    paddingTop: 12,
  },
  replaySecondary: {
    color: t.secondary,
    fontSize: 12,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
    paddingHorizontal: 14,
    marginTop: 1,
  },
  replayRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    height: 44,
    paddingHorizontal: 4,
    marginTop: 2,
    direction: 'ltr' as const,
  },
  replayStep: {
    width: 44,
    height: 44,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  replayStepText: {
    color: t.link,
    fontSize: 22,
    fontWeight: '600' as const,
  },
  replayStepTextOff: {
    color: t.chevron,
  },
  replayTrack: {
    flex: 1,
    height: 44,
  },
  replayRail: {
    position: 'absolute' as const,
    top: 27,
    backgroundColor: t.secondary,
    borderRadius: 2,
  },
  replayStem: {
    position: 'absolute' as const,
    top: 9,
    width: 2,
    height: 26,
    backgroundColor: t.primary,
  },
  replayKnob: {
    position: 'absolute' as const,
    backgroundColor: t.primary,
  },
  replayTickProblem: {
    position: 'absolute' as const,
    top: 14,
    width: 2,
    height: 12,
    backgroundColor: t.badText,
  },
  replayTickCrash: {
    position: 'absolute' as const,
    top: 10,
    width: 4,
    height: 16,
    backgroundColor: t.badText,
  },
  replayTickScreen: {
    position: 'absolute' as const,
    top: 33,
    width: 2,
    height: 6,
    backgroundColor: t.secondary,
  },
  replayEmpty: {
    height: 44,
    marginTop: 2,
    paddingHorizontal: 14,
    justifyContent: 'center' as const,
  },
  replayEmptyText: {
    color: t.secondary,
    fontSize: 12,
    fontWeight: '600' as const,
  },
}));

const NO_MARKS: Pick<ReplayMarks, 'crashes' | 'problems' | 'screens'> = {
  crashes: [],
  problems: [],
  screens: [],
};

/** Tick marks: rebuilt per session and width, never when the cursor moves. */
const Ticks = memo(function Ticks({
  marks,
  width,
  range,
}: {
  marks: Pick<ReplayMarks, 'crashes' | 'problems' | 'screens'>;
  width: number;
  range: Range;
}): ReactElement {
  const { styles } = useStyles();
  const ticks = useMemo(
    () => bucketTicks(width > 0 ? marks : NO_MARKS, width, range),
    [marks, width, range],
  );
  return (
    <>
      {ticks.map((tick) => (
        <View
          key={`${tick.kind}-${tick.x}`}
          testID={`inspector-scrubber-tick-${tick.kind}`}
          style={[
            tick.kind === 'crash'
              ? styles.replayTickCrash
              : tick.kind === 'problem'
                ? styles.replayTickProblem
                : styles.replayTickScreen,
            { left: tick.x - (tick.kind === 'crash' ? 2 : 1) },
          ]}
        />
      ))}
    </>
  );
});

/**
 * The panel's card while Paused or viewing a previous session: where the
 * cursor is and the track to move it. The fine cursor lives here and only the
 * readouts and rail follow it; the modal is told about it at most every 100 ms
 * and on release.
 */
export function ReplayCard({
  replay,
  onCommit,
  onList = false,
}: {
  replay: Replay;
  onCommit: (t: number) => void;
  onList?: boolean;
}): ReactElement {
  const { styles } = useStyles();
  // The card re-renders on its own while a finger moves, which the modal's
  // render does not cover.
  markInspectorUiRender();

  const { range, marks, scrubbable, source } = replay;
  const [t, setT] = useState(replay.t);
  const [width, setWidth] = useState(0);
  const [touched, setTouched] = useState(false);
  const track = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef<number | null>(null);
  const startX = useRef(0);
  const dragged = useRef(false);
  const current = useRef(replay.t);
  const lastCommit = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  useEffect(
    () => () => {
      if (pending.current) {
        clearTimeout(pending.current);
      }
    },
    [],
  );

  const send = (value: number): void => {
    lastCommit.current = Date.now();
    markQuiet(QUIET_MS);
    onCommitRef.current(value);
  };

  const commit = (value: number, now: boolean): void => {
    if (pending.current) {
      clearTimeout(pending.current);
      pending.current = null;
    }
    // Capped, or a clock set back would hold the tabs until it catches up.
    const wait = Math.min(
      COMMIT_EVERY_MS,
      COMMIT_EVERY_MS - (Date.now() - lastCommit.current),
    );
    if (now || wait <= 0) {
      send(value);
      return;
    }
    pending.current = setTimeout(() => {
      pending.current = null;
      send(current.current);
    }, wait);
  };

  const moveTo = (value: number, now: boolean): void => {
    current.current = value;
    setT(value);
    commit(value, now);
  };

  const measure = (): void => {
    const node = track.current;
    if (typeof node?.measureInWindow === 'function') {
      node.measureInWindow((x) => {
        origin.current = x;
      });
    }
  };

  const xOf = (e: GestureResponderEvent): number =>
    e.nativeEvent.pageX - (origin.current ?? 0);

  const at = useMemo(
    () => (t === replay.t ? replay.at : stateAt(t, source.data)),
    [t, replay.t, replay.at, source],
  );
  const sampleText = sampleReadout(at.sample);
  const { descriptor } = source;
  const spokenAt = (value: number, { screen, state }: ReplayState): string => {
    const last = state.timeline[state.timeline.length - 1];
    const label = last && value - last.timestamp < 50 ? last.label : null;
    return spokenReadout(descriptor, value, range.end, screen, label);
  };

  const step = (dir: -1 | 1): number | null => {
    const target = stepTarget(dir, current.current, marks.steps, range);
    if (target !== null) {
      moveTo(target, true);
    }
    return target;
  };

  const onAction = (e: AccessibilityActionEvent): void => {
    const { actionName } = e.nativeEvent;
    if (actionName !== 'increment' && actionName !== 'decrement') {
      return;
    }
    const target = step(actionName === 'increment' ? 1 : -1);
    // VoiceOver reads the new value by itself; TalkBack does not for a text one.
    if (target !== null && Platform.OS === 'android') {
      announce(spokenAt(target, stateAt(target, source.data)));
    }
  };

  const onLayout = (e: LayoutChangeEvent): void => {
    setWidth(e.nativeEvent.layout.width);
    measure();
  };

  const knob = touched ? KNOB_TOUCHED : KNOB;
  const x = tToX(t, width, range);

  return (
    <View
      testID="inspector-replay-card"
      style={[styles.replayCard, onList ? styles.onList : styles.onGrouped]}
    >
      <View
        // The track speaks the position; without one the text is all there is.
        accessibilityElementsHidden={scrubbable}
        importantForAccessibility={scrubbable ? 'no-hide-descendants' : 'auto'}
      >
        <Text
          testID="inspector-scrubber-readout"
          style={styles.replayPrimary}
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
        >
          {primaryReadout(descriptor, t, range.end)}
        </Text>
        <Text
          testID="inspector-scrubber-time"
          style={styles.replaySecondary}
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
        >
          {secondaryReadout(t, at.screen)}
        </Text>
      </View>
      {sampleText !== null ? (
        <Text
          testID="inspector-scrubber-sample"
          style={styles.replaySecondary}
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
        >
          {sampleText}
        </Text>
      ) : null}
      {scrubbable ? (
        <View style={styles.replayRow}>
          <Pressable
            testID="inspector-scrubber-prev"
            accessibilityRole="button"
            accessibilityLabel="Previous event"
            accessibilityState={{ disabled: t <= range.start }}
            disabled={t <= range.start}
            onPress={() => step(-1)}
            style={styles.replayStep}
          >
            <Text
              allowFontScaling={false}
              style={[
                styles.replayStepText,
                t <= range.start && styles.replayStepTextOff,
              ]}
            >
              ‹
            </Text>
          </Pressable>
          <View
            ref={track}
            testID="inspector-scrubber-track"
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel="Replay position"
            accessibilityValue={{ text: spokenAt(t, at) }}
            accessibilityActions={[
              { name: 'increment' },
              { name: 'decrement' },
            ]}
            onAccessibilityAction={onAction}
            // Without a handler VoiceOver's double tap touches the middle of
            // the track and moves the cursor there.
            onAccessibilityTap={() => undefined}
            hitSlop={{ top: 8, bottom: 4 }}
            style={styles.replayTrack}
            onLayout={onLayout}
            onStartShouldSetResponder={() => true}
            onMoveShouldSetResponder={() => true}
            onResponderTerminationRequest={() => false}
            onResponderGrant={(e) => {
              Keyboard.dismiss();
              if (origin.current === null) {
                origin.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
              }
              measure();
              startX.current = xOf(e);
              dragged.current = false;
              setTouched(true);
              moveTo(xToT(startX.current, width, range), false);
              return true;
            }}
            onResponderMove={(e) => {
              const finger = xOf(e);
              if (Math.abs(finger - startX.current) > DRAG_THRESHOLD) {
                dragged.current = true;
              }
              moveTo(xToT(finger, width, range), false);
            }}
            onResponderRelease={(e) => {
              setTouched(false);
              const snapped = dragged.current
                ? null
                : snapToMark(xOf(e), width, range, marks);
              moveTo(snapped ?? current.current, true);
            }}
            onResponderTerminate={() => {
              setTouched(false);
              moveTo(current.current, true);
            }}
          >
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <View
                style={[
                  styles.replayRail,
                  {
                    left: RAIL_INSET,
                    width: Math.max(0, x - RAIL_INSET),
                    height: 4,
                    top: 27,
                  },
                ]}
              />
              <View
                style={[
                  styles.replayRail,
                  {
                    left: x,
                    width: Math.max(0, width - RAIL_INSET - x),
                    height: 2,
                    top: 28,
                  },
                ]}
              />
              <View style={[styles.replayStem, { left: x - 1 }]} />
              <Ticks marks={marks} width={width} range={range} />
              <View
                testID="inspector-scrubber-knob"
                style={[
                  styles.replayKnob,
                  {
                    left: x - knob / 2,
                    top: KNOB_TOP - knob / 2,
                    width: knob,
                    height: knob,
                    borderRadius: knob / 2,
                  },
                ]}
              />
            </View>
          </View>
          <Pressable
            testID="inspector-scrubber-next"
            accessibilityRole="button"
            accessibilityLabel="Next event"
            accessibilityState={{ disabled: t >= range.end }}
            disabled={t >= range.end}
            onPress={() => step(1)}
            style={styles.replayStep}
          >
            <Text
              allowFontScaling={false}
              style={[
                styles.replayStepText,
                t >= range.end && styles.replayStepTextOff,
              ]}
            >
              ›
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.replayEmpty}>
          <Text
            testID="inspector-scrubber-empty"
            style={styles.replayEmptyText}
            maxFontSizeMultiplier={1.3}
          >
            Nothing to scrub: less than a second of data.
          </Text>
        </View>
      )}
    </View>
  );
}
