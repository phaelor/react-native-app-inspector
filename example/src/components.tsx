import React, {memo, useEffect, useRef} from 'react';
import {Animated, Image, Pressable, StyleSheet, Text, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import {currentPrice, formatPrice, salePercent} from './api';
import type {ProductSummary} from './api';
import {toggleSaved, useIsSaved} from './saved';
import {radius, serif, space} from './theme';
import type {Palette} from './theme';

const HIT_SLOP = {top: 8, bottom: 8, left: 8, right: 8};

// U+FE0E keeps the heart a text glyph; Android otherwise swaps in the emoji.
const HEART = '\u2665\uFE0E';

export function SaveButton({
  product,
  colors,
  style,
}: {
  product: ProductSummary;
  colors: Palette;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const saved = useIsSaved(product.id);
  return (
    <Pressable
      testID={`save-${product.id}`}
      accessibilityRole="button"
      accessibilityState={{selected: saved}}
      accessibilityLabel={saved ? 'Remove from saved' : 'Save'}
      hitSlop={HIT_SLOP}
      onPress={() => toggleSaved(product.id, product.title)}
      style={({pressed}) => [
        styles.save,
        saved
          ? {backgroundColor: colors.accent, borderColor: colors.accent}
          : {backgroundColor: colors.surface, borderColor: colors.hairline},
        pressed && styles.pressed,
        style,
      ]}>
      <Text
        style={[styles.heart, {color: saved ? colors.onAccent : colors.muted}]}>
        {HEART}
      </Text>
    </Pressable>
  );
}

export function Rating({
  value,
  colors,
  count,
}: {
  value: number;
  colors: Palette;
  count?: number;
}): React.JSX.Element {
  return (
    <Text style={[styles.rating, {color: colors.muted}]}>
      <Text style={{color: colors.accent}}>★</Text> {value.toFixed(1)}
      {count === undefined ? '' : ` · ${count} reviews`}
    </Text>
  );
}

export function Price({
  product,
  colors,
  size = 16,
}: {
  product: ProductSummary;
  colors: Palette;
  size?: number;
}): React.JSX.Element {
  const onSale = salePercent(product) > 0;
  return (
    <View style={styles.priceRow}>
      <Text style={[styles.price, {color: colors.ink, fontSize: size}]}>
        {formatPrice(currentPrice(product))}
      </Text>
      {onSale ? (
        <Text style={[styles.listPrice, {color: colors.muted}]}>
          {formatPrice(product.price)}
        </Text>
      ) : null}
    </View>
  );
}

export function SaleBadge({
  product,
  colors,
  style,
}: {
  product: ProductSummary;
  colors: Palette;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element | null {
  const percent = salePercent(product);
  if (percent === 0) {
    return null;
  }
  return (
    <View style={[styles.badge, {backgroundColor: colors.accent}, style]}>
      <Text style={[styles.badgeText, {color: colors.onAccent}]}>
        −{percent}%
      </Text>
    </View>
  );
}

export const ProductCard = memo(function Card({
  product,
  colors,
  width,
  onPress,
}: {
  product: ProductSummary;
  colors: Palette;
  width: number;
  onPress: (product: ProductSummary) => void;
}): React.JSX.Element {
  return (
    <View style={{width}}>
      <Pressable
        testID={`product-${product.id}`}
        accessibilityRole="button"
        accessibilityLabel={`${product.title}, ${formatPrice(
          currentPrice(product),
        )}, rated ${product.rating.toFixed(1)}`}
        onPress={() => onPress(product)}
        style={({pressed}) => pressed && styles.pressed}>
        <View
          style={[styles.tile, {backgroundColor: colors.tile, height: width}]}>
          {product.thumbnail ? (
            <Image
              source={{uri: product.thumbnail}}
              style={styles.tileImage}
              resizeMode="contain"
            />
          ) : null}
          <SaleBadge
            product={product}
            colors={colors}
            style={styles.tileBadge}
          />
        </View>
        <Text numberOfLines={1} style={[styles.eyebrow, {color: colors.muted}]}>
          {product.brand ?? product.category.replace(/-/g, ' ')}
        </Text>
        <Text numberOfLines={2} style={[styles.cardTitle, {color: colors.ink}]}>
          {product.title}
        </Text>
        <View style={styles.cardMeta}>
          <Price product={product} colors={colors} />
          <Rating value={product.rating} colors={colors} />
        </View>
      </Pressable>
      <SaveButton product={product} colors={colors} style={styles.tileSave} />
    </View>
  );
});

export function Skeleton({
  colors,
  style,
}: {
  colors: Palette;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const pulse = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 700,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.5,
          duration: 700,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View
      style={[
        styles.skeleton,
        {backgroundColor: colors.tile, opacity: pulse},
        style,
      ]}
    />
  );
}

export function Notice({
  title,
  body,
  action,
  onAction,
  colors,
}: {
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
  colors: Palette;
}): React.JSX.Element {
  return (
    <View style={styles.notice}>
      <Text style={[styles.noticeTitle, {color: colors.ink}]}>{title}</Text>
      <Text style={[styles.noticeBody, {color: colors.muted}]}>{body}</Text>
      {action && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={({pressed}) => [
            styles.noticeAction,
            {borderColor: colors.ink},
            pressed && styles.pressed,
          ]}>
          <Text style={[styles.noticeActionText, {color: colors.ink}]}>
            {action}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: {opacity: 0.6},
  save: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heart: {fontSize: 15, lineHeight: 18},
  rating: {fontSize: 12, fontVariant: ['tabular-nums']},
  priceRow: {flexDirection: 'row', alignItems: 'baseline', gap: 6},
  price: {fontFamily: serif, fontWeight: '700'},
  listPrice: {fontSize: 12, textDecorationLine: 'line-through'},
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  badgeText: {fontSize: 11, fontWeight: '700', letterSpacing: 0.2},
  tile: {
    borderRadius: radius.md,
    overflow: 'hidden',
    marginBottom: space.sm,
  },
  tileImage: {flex: 1, margin: space.md},
  tileBadge: {position: 'absolute', left: space.sm, top: space.sm},
  tileSave: {position: 'absolute', right: space.sm, top: space.sm},
  eyebrow: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  cardTitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '500',
    marginTop: 2,
    minHeight: 38,
  },
  cardMeta: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: space.sm,
    rowGap: 2,
    marginTop: space.xs,
  },
  skeleton: {borderRadius: radius.md},
  notice: {
    alignItems: 'center',
    paddingHorizontal: space.xxl,
    paddingVertical: 56,
  },
  noticeTitle: {fontFamily: serif, fontSize: 22, textAlign: 'center'},
  noticeBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: space.sm,
  },
  noticeAction: {
    marginTop: space.lg,
    paddingHorizontal: space.xl,
    paddingVertical: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  noticeActionText: {fontSize: 14, fontWeight: '600'},
});
