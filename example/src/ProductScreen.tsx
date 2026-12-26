import React, {useEffect, useState} from 'react';
import {
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import type {NativeScrollEvent, NativeSyntheticEvent} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {AppInspector} from 'react-native-app-inspector';
import {fetchProduct, fetchRelated, isAbort} from './api';
import type {Product, ProductSummary, Review} from './api';
import {
  Notice,
  Price,
  ProductCard,
  Rating,
  SaleBadge,
  SaveButton,
  Skeleton,
} from './components';
import {toggleSaved, useIsSaved} from './saved';
import {radius, serif, space} from './theme';
import type {Palette} from './theme';

const GUTTER = space.lg;
const MAX_GALLERY_HEIGHT = 420;
const RELATED_CARD_WIDTH = 148;

type Details =
  | {status: 'loading'}
  | {status: 'error'}
  | {status: 'ready'; product: Product};

function useProduct(id: number): {details: Details; retry: () => void} {
  const [details, setDetails] = useState<Details>({status: 'loading'});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const done = AppInspector.beginInteraction('Open product');
    setDetails({status: 'loading'});
    fetchProduct(id, controller.signal)
      .then(
        product => {
          if (!controller.signal.aborted) {
            setDetails({status: 'ready', product});
          }
        },
        () => {
          if (!controller.signal.aborted) {
            setDetails({status: 'error'});
          }
        },
      )
      .finally(done);
    return () => controller.abort();
  }, [id, attempt]);

  return {details, retry: () => setAttempt(count => count + 1)};
}

function useRelated(product: ProductSummary): ProductSummary[] {
  const [related, setRelated] = useState<ProductSummary[]>([]);
  useEffect(() => {
    if (!product.category) {
      return;
    }
    const controller = new AbortController();
    fetchRelated(product, controller.signal).then(setRelated, error => {
      // The shelf is optional: the page is complete without it.
      if (!isAbort(error)) {
        console.warn('Related products failed to load', error);
      }
    });
    return () => controller.abort();
  }, [product]);
  return related;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('en-US', {month: 'short', year: 'numeric'});
}

function Gallery({
  images,
  width,
  colors,
}: {
  images: string[];
  width: number;
  colors: Palette;
}): React.JSX.Element {
  const [page, setPage] = useState(0);
  const height = Math.min(width, MAX_GALLERY_HEIGHT);

  const onScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ): void => {
    setPage(Math.round(event.nativeEvent.contentOffset.x / width));
  };

  return (
    <View style={{backgroundColor: colors.tile}}>
      <ScrollView
        testID="product-gallery"
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScrollEnd}>
        {images.map(uri => (
          <Image
            key={uri}
            source={{uri}}
            resizeMode="contain"
            style={{width, height}}
          />
        ))}
      </ScrollView>
      {images.length > 1 ? (
        <View style={styles.dots} pointerEvents="none">
          {images.map((uri, index) => (
            <View
              key={uri}
              style={[
                styles.dot,
                index === page
                  ? {backgroundColor: colors.ink}
                  : [styles.dotIdle, {backgroundColor: colors.muted}],
              ]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function DetailRow({
  label,
  value,
  colors,
}: {
  label: string;
  value: string;
  colors: Palette;
}): React.JSX.Element | null {
  if (!value) {
    return null;
  }
  return (
    <View style={[styles.detailRow, {borderTopColor: colors.hairline}]}>
      <Text style={[styles.detailLabel, {color: colors.muted}]}>{label}</Text>
      <Text style={[styles.detailValue, {color: colors.ink}]}>{value}</Text>
    </View>
  );
}

function ReviewItem({
  review,
  colors,
}: {
  review: Review;
  colors: Palette;
}): React.JSX.Element {
  const stars = Math.max(0, Math.min(5, Math.round(review.rating)));
  return (
    <View style={[styles.review, {borderTopColor: colors.hairline}]}>
      <View style={styles.reviewHead}>
        <Text style={[styles.reviewName, {color: colors.ink}]}>
          {review.reviewerName}
        </Text>
        <Text style={[styles.reviewDate, {color: colors.muted}]}>
          {formatDate(review.date)}
        </Text>
      </View>
      <Text
        accessibilityLabel={`${stars} out of 5`}
        style={[styles.reviewStars, {color: colors.accent}]}>
        {'★'.repeat(stars)}
        <Text style={{color: colors.muted}}>{'☆'.repeat(5 - stars)}</Text>
      </Text>
      <Text style={[styles.reviewText, {color: colors.ink}]}>
        {review.comment}
      </Text>
    </View>
  );
}

function SaveCta({
  product,
  colors,
}: {
  product: ProductSummary;
  colors: Palette;
}): React.JSX.Element {
  const saved = useIsSaved(product.id);
  return (
    <Pressable
      testID="save-cta"
      accessibilityRole="button"
      accessibilityState={{selected: saved}}
      onPress={() => toggleSaved(product.id, product.title)}
      style={({pressed}) => [
        styles.cta,
        saved
          ? {borderColor: colors.ink}
          : {backgroundColor: colors.ink, borderColor: colors.ink},
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.ctaText, {color: saved ? colors.ink : colors.bg}]}>
        {saved ? 'Saved' : 'Save for later'}
      </Text>
    </Pressable>
  );
}

export function ProductScreen({
  product,
  colors,
  onBack,
  onOpen,
}: {
  product: ProductSummary;
  colors: Palette;
  onBack: () => void;
  onOpen: (product: ProductSummary) => void;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const {width} = useWindowDimensions();
  const {details, retry} = useProduct(product.id);
  const related = useRelated(product);

  const full = details.status === 'ready' ? details.product : null;
  const shown = full ?? product;
  const images =
    full && full.images.length > 0
      ? full.images
      : [product.thumbnail].filter(Boolean);
  const inStock = full ? full.stock > 0 : true;

  return (
    <View style={[styles.screen, {backgroundColor: colors.bg}]}>
      <ScrollView
        testID="product-scroll"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{paddingBottom: insets.bottom + 96}}>
        <View style={{paddingTop: insets.top, backgroundColor: colors.tile}}>
          <Gallery images={images} width={width} colors={colors} />
        </View>

        <View style={styles.body}>
          <Text style={[styles.eyebrow, {color: colors.muted}]}>
            {shown.brand ?? shown.category.replace(/-/g, ' ')}
          </Text>
          <Text style={[styles.title, {color: colors.ink}]}>{shown.title}</Text>
          <View style={styles.metaRow}>
            <Rating
              value={shown.rating}
              count={full?.reviews.length}
              colors={colors}
            />
            <SaleBadge product={shown} colors={colors} />
          </View>

          <View style={styles.priceBlock}>
            <Price product={shown} colors={colors} size={26} />
          </View>
          <SaveCta product={shown} colors={colors} />

          {details.status === 'loading' ? (
            <View style={styles.block}>
              <Skeleton colors={colors} style={styles.line} />
              <Skeleton colors={colors} style={styles.line} />
              <Skeleton colors={colors} style={styles.lineShort} />
            </View>
          ) : null}

          {details.status === 'error' ? (
            <Notice
              title="Details didn’t load"
              body="Check your connection and try again."
              action="Try again"
              onAction={retry}
              colors={colors}
            />
          ) : null}

          {full ? (
            <>
              <View style={styles.stock}>
                <View
                  style={[
                    styles.stockDot,
                    {
                      backgroundColor: inStock
                        ? colors.positive
                        : colors.accent,
                    },
                  ]}
                />
                <Text style={[styles.stockText, {color: colors.ink}]}>
                  {full.availabilityStatus ||
                    (inStock ? 'In stock' : 'Out of stock')}
                  {inStock && full.stock <= 10 ? ` · ${full.stock} left` : ''}
                </Text>
              </View>

              <Text style={[styles.description, {color: colors.ink}]}>
                {full.description}
              </Text>

              <View style={styles.block}>
                <DetailRow
                  label="Shipping"
                  value={full.shippingInformation}
                  colors={colors}
                />
                <DetailRow
                  label="Returns"
                  value={full.returnPolicy}
                  colors={colors}
                />
                <DetailRow
                  label="Warranty"
                  value={full.warrantyInformation}
                  colors={colors}
                />
                <DetailRow label="SKU" value={full.sku} colors={colors} />
              </View>

              {full.reviews.length > 0 ? (
                <View style={styles.block}>
                  <Text style={[styles.heading, {color: colors.ink}]}>
                    Reviews
                  </Text>
                  {full.reviews.map((review, index) => (
                    <ReviewItem
                      key={`${review.reviewerName}-${index}`}
                      review={review}
                      colors={colors}
                    />
                  ))}
                </View>
              ) : null}
            </>
          ) : null}
        </View>

        {related.length > 0 ? (
          <View>
            <Text
              style={[
                styles.heading,
                styles.shelfHeading,
                {color: colors.ink},
              ]}>
              You may also like
            </Text>
            <FlatList
              testID="related-shelf"
              horizontal
              data={related}
              keyExtractor={item => String(item.id)}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.shelf}
              renderItem={({item}) => (
                <ProductCard
                  product={item}
                  colors={colors}
                  width={RELATED_CARD_WIDTH}
                  onPress={onOpen}
                />
              )}
            />
          </View>
        ) : null}
      </ScrollView>

      <View
        style={[styles.topBar, {top: insets.top + space.sm}]}
        pointerEvents="box-none">
        <Pressable
          testID="product-back"
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={8}
          onPress={onBack}
          style={({pressed}) => [
            styles.round,
            {backgroundColor: colors.surface, borderColor: colors.hairline},
            pressed && styles.pressed,
          ]}>
          <View style={[styles.chevron, {borderColor: colors.ink}]} />
        </Pressable>
        <SaveButton product={product} colors={colors} style={styles.round} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1},
  pressed: {opacity: 0.6},
  dots: {
    position: 'absolute',
    bottom: space.md,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
  },
  dot: {width: 6, height: 6, borderRadius: 3},
  dotIdle: {opacity: 0.4},
  body: {paddingHorizontal: GUTTER, paddingTop: space.xl},
  eyebrow: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  title: {
    fontFamily: serif,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.3,
    marginTop: space.xs,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginTop: space.sm,
  },
  priceBlock: {marginTop: space.lg},
  block: {marginTop: space.xl},
  line: {height: 14, borderRadius: 7, marginBottom: space.md},
  lineShort: {height: 14, borderRadius: 7, width: '60%'},
  stock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.lg,
  },
  stockDot: {width: 8, height: 8, borderRadius: 4},
  stockText: {fontSize: 13, fontWeight: '500'},
  description: {fontSize: 15, lineHeight: 23, marginTop: space.lg},
  detailRow: {
    flexDirection: 'row',
    gap: space.lg,
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  detailLabel: {width: 84, fontSize: 13},
  detailValue: {flex: 1, fontSize: 13, fontWeight: '500'},
  heading: {fontFamily: serif, fontSize: 20, marginBottom: space.md},
  review: {paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth},
  reviewHead: {flexDirection: 'row', justifyContent: 'space-between'},
  reviewName: {fontSize: 14, fontWeight: '600'},
  reviewDate: {fontSize: 12},
  reviewStars: {fontSize: 12, letterSpacing: 1, marginTop: 2},
  reviewText: {fontSize: 14, lineHeight: 20, marginTop: space.xs},
  shelfHeading: {paddingHorizontal: GUTTER, marginTop: space.xl},
  shelf: {paddingHorizontal: GUTTER, gap: space.md},
  topBar: {
    position: 'absolute',
    left: GUTTER,
    right: GUTTER,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  round: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chevron: {
    width: 10,
    height: 10,
    marginLeft: 4,
    borderLeftWidth: 2,
    borderBottomWidth: 2,
    transform: [{rotate: '45deg'}],
  },
  cta: {
    height: 50,
    marginTop: space.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: {fontSize: 15, fontWeight: '600'},
});
