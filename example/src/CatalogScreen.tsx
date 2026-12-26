import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {AppInspector, InspectorProfiler} from 'react-native-app-inspector';
import {fetchCategories, isAbort} from './api';
import type {Category, ProductSummary} from './api';
import {Notice, ProductCard, Skeleton} from './components';
import {useSavedCount} from './saved';
import {radius, serif, space} from './theme';
import type {Palette} from './theme';
import {useCatalog} from './useCatalog';

const GUTTER = space.lg;
const COLUMN_GAP = space.md;
const SEARCH_DEBOUNCE_MS = 350;
const SKELETONS = [0, 1, 2, 3, 4, 5];
const CHIP_HIT_SLOP = {top: 5, bottom: 5};

function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function useCategories(): Category[] {
  const [categories, setCategories] = useState<Category[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetchCategories(controller.signal).then(setCategories, error => {
      // The chips are optional: without them the catalog still works.
      if (!isAbort(error)) {
        console.warn('Categories failed to load', error);
      }
    });
    return () => controller.abort();
  }, []);
  return categories;
}

function SearchField({
  value,
  onChange,
  colors,
}: {
  value: string;
  onChange: (text: string) => void;
  colors: Palette;
}): React.JSX.Element {
  return (
    <View
      style={[
        styles.search,
        {backgroundColor: colors.surface, borderColor: colors.hairline},
      ]}>
      <View style={styles.lens}>
        <View style={[styles.lensRing, {borderColor: colors.muted}]} />
        <View style={[styles.lensHandle, {backgroundColor: colors.muted}]} />
      </View>
      <TextInput
        testID="search-input"
        value={value}
        onChangeText={onChange}
        placeholder="Search the store"
        placeholderTextColor={colors.muted}
        selectionColor={colors.accent}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={[styles.searchInput, {color: colors.ink}]}
      />
      {value ? (
        <Pressable
          testID="search-clear"
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={12}
          onPress={() => onChange('')}>
          <Text style={[styles.clear, {color: colors.muted}]}>×</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Chip({
  label,
  active,
  onPress,
  colors,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  colors: Palette;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{selected: active}}
      hitSlop={CHIP_HIT_SLOP}
      onPress={onPress}
      style={({pressed}) => [
        styles.chip,
        {
          backgroundColor: active ? colors.ink : 'transparent',
          borderColor: active ? colors.ink : colors.hairline,
        },
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.chipText, {color: active ? colors.bg : colors.ink}]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function CatalogScreen({
  colors,
  onOpen,
}: {
  colors: Palette;
  onOpen: (product: ProductSummary) => void;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const {width} = useWindowDimensions();
  const cardWidth = Math.floor((width - GUTTER * 2 - COLUMN_GAP) / 2);

  const [text, setText] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const search = useDebounced(text.trim(), SEARCH_DEBOUNCE_MS);
  const categories = useCategories();
  const savedCount = useSavedCount();
  const catalog = useCatalog({search, category});
  const {items, total, phase, failed} = catalog;

  const marked = useRef(false);
  useEffect(() => {
    if (phase === 'ready' && !marked.current) {
      marked.current = true;
      AppInspector.mark('catalog-ready');
    }
  }, [phase]);

  const renderItem = useCallback(
    ({item}: {item: ProductSummary}) => (
      <ProductCard
        product={item}
        colors={colors}
        width={cardWidth}
        onPress={onOpen}
      />
    ),
    [colors, cardWidth, onOpen],
  );

  const summary = useMemo(() => {
    if (phase === 'loading') {
      return search ? `Searching for “${search}”…` : 'Loading…';
    }
    if (search) {
      return `${total} ${total === 1 ? 'result' : 'results'} for “${search}”`;
    }
    return `${total} ${total === 1 ? 'item' : 'items'}`;
  }, [phase, search, total]);

  const header = (
    <View>
      <ScrollView
        horizontal
        style={search ? styles.hidden : undefined}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.chips}>
        <Chip
          label="All"
          active={category === null}
          onPress={() => setCategory(null)}
          colors={colors}
        />
        {categories.map(item => (
          <Chip
            key={item.slug}
            label={item.name}
            active={category === item.slug}
            onPress={() => setCategory(item.slug)}
            colors={colors}
          />
        ))}
      </ScrollView>
      <Text style={[styles.summary, {color: colors.muted}]}>{summary}</Text>
      {failed === 'refresh' ? (
        <Pressable onPress={catalog.retry} style={styles.inlineError}>
          <Text style={[styles.inlineErrorText, {color: colors.accent}]}>
            Couldn’t refresh. Tap to try again.
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  let empty: React.JSX.Element | undefined;
  if (phase === 'loading') {
    empty = (
      <View style={styles.skeletonGrid}>
        {SKELETONS.map(key => (
          <View key={key} style={{width: cardWidth}}>
            <Skeleton colors={colors} style={{height: cardWidth}} />
            <Skeleton colors={colors} style={styles.skeletonLine} />
            <Skeleton colors={colors} style={styles.skeletonLineShort} />
          </View>
        ))}
      </View>
    );
  } else if (failed && items.length === 0) {
    empty = (
      <Notice
        title="The shelves didn’t load"
        body="Check your connection and try again."
        action="Try again"
        onAction={catalog.retry}
        colors={colors}
      />
    );
  } else {
    empty = (
      <Notice
        title="Nothing found"
        body={
          search
            ? `No items match “${search}”. Try a shorter word.`
            : 'This shelf is empty right now.'
        }
        action={search ? 'Clear search' : undefined}
        onAction={() => setText('')}
        colors={colors}
      />
    );
  }

  let footer: React.JSX.Element | undefined;
  if (phase === 'loadingMore') {
    footer = <ActivityIndicator color={colors.muted} style={styles.footer} />;
  } else if (failed === 'more') {
    footer = (
      <Pressable onPress={catalog.retry} style={styles.footer}>
        <Text style={[styles.inlineErrorText, {color: colors.accent}]}>
          Couldn’t load more. Tap to try again.
        </Text>
      </Pressable>
    );
  } else if (phase === 'ready' && items.length > 0 && items.length >= total) {
    footer = (
      <Text style={[styles.footer, styles.end, {color: colors.muted}]}>
        That’s everything
      </Text>
    );
  }

  return (
    <View style={[styles.screen, {backgroundColor: colors.bg}]}>
      <View style={[styles.top, {paddingTop: insets.top + space.sm}]}>
        <View style={styles.brandRow}>
          <Text style={[styles.brand, {color: colors.ink}]}>Marl</Text>
          <View
            testID="saved-count"
            accessibilityLabel={`${savedCount} saved`}
            accessible
            style={styles.savedPill}>
            <Text style={[styles.savedHeart, {color: colors.accent}]}>
              {'\u2665\uFE0E'}
            </Text>
            <Text style={[styles.savedText, {color: colors.ink}]}>
              {savedCount}
            </Text>
          </View>
        </View>
        <SearchField value={text} onChange={setText} colors={colors} />
      </View>
      <InspectorProfiler id="ProductGrid">
        <FlatList
          testID="product-grid"
          data={items}
          keyExtractor={item => String(item.id)}
          renderItem={renderItem}
          numColumns={2}
          columnWrapperStyle={styles.row}
          contentContainerStyle={[
            styles.list,
            {paddingBottom: insets.bottom + 96},
          ]}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          ListFooterComponent={footer}
          onEndReached={catalog.loadMore}
          onEndReachedThreshold={0.6}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={phase === 'refreshing'}
              onRefresh={catalog.refresh}
              tintColor={colors.muted}
              colors={[colors.accent]}
              progressBackgroundColor={colors.surface}
            />
          }
        />
      </InspectorProfiler>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1},
  pressed: {opacity: 0.6},
  hidden: {display: 'none'},
  top: {paddingHorizontal: GUTTER, paddingBottom: space.md},
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: space.md,
  },
  brand: {fontFamily: serif, fontSize: 34, letterSpacing: -0.5},
  savedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
  },
  savedHeart: {fontSize: 13},
  savedText: {fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums']},
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  lens: {width: 16, height: 16, marginRight: space.sm},
  lensRing: {width: 12, height: 12, borderRadius: 6, borderWidth: 1.5},
  lensHandle: {
    position: 'absolute',
    right: 0,
    bottom: 1,
    width: 6,
    height: 1.5,
    transform: [{rotate: '45deg'}],
  },
  searchInput: {flex: 1, fontSize: 15, paddingVertical: 0},
  clear: {fontSize: 22, lineHeight: 24},
  chips: {gap: space.sm, paddingHorizontal: GUTTER, paddingBottom: space.md},
  chip: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
  },
  chipText: {fontSize: 13, fontWeight: '500'},
  summary: {
    fontSize: 12,
    letterSpacing: 0.3,
    paddingHorizontal: GUTTER,
    marginBottom: space.md,
  },
  inlineError: {paddingHorizontal: GUTTER, marginBottom: space.md},
  inlineErrorText: {fontSize: 13, fontWeight: '500', textAlign: 'center'},
  list: {flexGrow: 1},
  row: {
    gap: COLUMN_GAP,
    paddingHorizontal: GUTTER,
    marginBottom: space.xl,
  },
  skeletonGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: COLUMN_GAP,
    rowGap: space.xl,
    paddingHorizontal: GUTTER,
  },
  skeletonLine: {height: 12, marginTop: space.md, borderRadius: 6},
  skeletonLineShort: {
    height: 12,
    width: '50%',
    marginTop: space.sm,
    borderRadius: 6,
  },
  footer: {paddingVertical: space.xl},
  end: {fontSize: 12, textAlign: 'center', letterSpacing: 0.3},
});
