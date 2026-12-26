/**
 * Two screens without a navigation library: the catalog stays mounted and
 * product pages slide in over it. The inspector calls here are the ones a host
 * without React Navigation makes itself (trackNavigation / mark).
 *
 * @format
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Animated,
  BackHandler,
  Easing,
  Keyboard,
  StatusBar,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import {AppInspector, InspectorProfiler} from 'react-native-app-inspector';
import type {ProductSummary} from './api';
import {CatalogScreen} from './CatalogScreen';
import {ProductScreen} from './ProductScreen';
import {useTheme} from './theme';
import type {Palette} from './theme';

interface Entry {
  key: number;
  product: ProductSummary;
  closing: boolean;
}

function ProductLayer({
  entry,
  colors,
  onBack,
  onOpen,
  onClosed,
}: {
  entry: Entry;
  colors: Palette;
  onBack: () => void;
  onOpen: (product: ProductSummary) => void;
  onClosed: (key: number) => void;
}): React.JSX.Element {
  const {width} = useWindowDimensions();
  const progress = useRef(new Animated.Value(0)).current;
  const {key, closing} = entry;

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: closing ? 0 : 1,
      duration: closing ? 220 : 320,
      easing: closing ? Easing.in(Easing.cubic) : Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start(({finished}) => {
      if (finished && closing) {
        onClosed(key);
      }
    });
    return () => animation.stop();
  }, [progress, closing, key, onClosed]);

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [width, 0],
  });

  return (
    <Animated.View
      pointerEvents={closing ? 'none' : 'auto'}
      style={[StyleSheet.absoluteFill, {transform: [{translateX}]}]}>
      <InspectorProfiler id="Product">
        <ProductScreen
          product={entry.product}
          colors={colors}
          onBack={onBack}
          onOpen={onOpen}
        />
      </InspectorProfiler>
    </Animated.View>
  );
}

export function Shop(): React.JSX.Element {
  const {dark, colors} = useTheme();
  const [stack, setStack] = useState<Entry[]>([]);
  const nextKey = useRef(0);

  const open = useCallback((product: ProductSummary) => {
    Keyboard.dismiss();
    setStack(prev => {
      const top = prev[prev.length - 1];
      // A double tap on a card must not open the same page twice.
      if (top && !top.closing && top.product.id === product.id) {
        return prev;
      }
      return [...prev, {key: nextKey.current++, product, closing: false}];
    });
  }, []);

  const back = useCallback(() => {
    setStack(prev => {
      const top = prev[prev.length - 1];
      // While a page is sliding out, a second back must not pop the next one.
      if (!top || top.closing) {
        return prev;
      }
      return [...prev.slice(0, -1), {...top, closing: true}];
    });
  }, []);

  const closed = useCallback((key: number) => {
    setStack(prev => prev.filter(entry => entry.key !== key));
  }, []);

  const active = stack.filter(entry => !entry.closing);
  const activeKey = active.length > 0 ? active[active.length - 1].key : null;

  useEffect(() => {
    AppInspector.mark('app-start');
  }, []);

  useEffect(() => {
    AppInspector.trackNavigation(activeKey === null ? 'Catalog' : 'Product');
  }, [activeKey]);

  useEffect(() => {
    if (activeKey === null) {
      return;
    }
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        back();
        return true;
      },
    );
    return () => subscription.remove();
  }, [activeKey, back]);

  const covered = activeKey !== null;

  return (
    <View style={[styles.root, {backgroundColor: colors.bg}]}>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      <View
        style={styles.root}
        accessibilityElementsHidden={covered}
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}>
        <InspectorProfiler id="Catalog">
          <CatalogScreen colors={colors} onOpen={open} />
        </InspectorProfiler>
      </View>
      {stack.map(entry => (
        <ProductLayer
          key={entry.key}
          entry={entry}
          colors={colors}
          onBack={back}
          onOpen={open}
          onClosed={closed}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
});
