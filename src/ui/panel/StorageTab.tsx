import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
} from 'react';
import type { ReactElement } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  View,
  type ListRenderItem,
} from 'react-native';
import { plural } from '../../core/plural';
import { AppInspector } from '../../core';
import {
  formatSize,
  listEntries,
  type StorageEntrySummary,
} from '../../modules/storage';
import { confirmDestructive } from './confirmDestructive';
import { EmptyState } from './EmptyState';
import { HeaderActionContext } from './headerContext';
import { LargeTitle } from './LargeTitle';
import { useListHead } from './sectionParts';
import { SearchField } from './SearchField';
import { SegmentSwitch } from './SegmentSwitch';
import { Separator } from './Separator';
import { StorageDetail } from './StorageDetail';
import { StorageRow } from './StorageRow';
import { themed } from './themed';
import { useSelection, type SelectionProps } from './useSelection';

// A segmented control gets unreadable beyond this.
const MAX_SEGMENTS = 3;

const useStyles = themed((t) => ({
  fill: { flex: 1 },
  head: { paddingHorizontal: 16 },
  content: { paddingHorizontal: 16, paddingBottom: 16 },
  detail: { paddingHorizontal: 16, paddingBottom: 24 },
  titleRow: {
    flexDirection: 'row' as const,
    alignItems: 'flex-end' as const,
    gap: 12,
  },
  clear: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center' as const,
    alignItems: 'flex-end' as const,
  },
  clearText: { color: t.link, fontSize: 17 },
  chips: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: 8,
    marginTop: 6,
  },
  chip: {
    minHeight: 44,
    justifyContent: 'center' as const,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: t.field,
  },
  chipActive: { backgroundColor: t.primary },
  chipText: { color: t.label, fontSize: 13 },
  chipTextActive: { color: t.primaryText, fontWeight: '600' as const },
}));

const keyOf = (entry: StorageEntrySummary): string => entry.key;

/**
 * Browses the configured key/value stores: keys with sizes and previews, a
 * JSON-aware value view, edit/delete per key and a confirmed clear-all. Owns
 * its scrolling.
 */
export function StorageTab({
  search = '',
  onSearchChange,
  storeIndex,
  onStoreIndexChange,
  reloadKey,
  ...selection
}: {
  search?: string;
  /** For a section that draws its own search field. */
  onSearchChange?: (text: string) => void;
  /** Which store is shown, when the owner keeps it. */
  storeIndex?: number;
  onStoreIndexChange?: (index: number) => void;
  /** A change reads the keys again. */
  reloadKey?: number;
} & SelectionProps): ReactElement {
  const { styles } = useStyles();
  const placeHead = useListHead();
  const storages = AppInspector.getStorages();
  const [ownIndex, setOwnIndex] = useState(0);
  const index = storeIndex ?? ownIndex;
  const setIndex = onStoreIndexChange ?? setOwnIndex;
  const [entries, setEntries] = useState<StorageEntrySummary[] | null>(null);
  // While a reload is in flight the key may still exist, so don't reset it.
  const [selectedKey, setSelectedKey] = useSelection(
    selection,
    (key) => entries === null || entries.some((entry) => entry.key === key),
  );
  const adapter = storages[Math.min(index, storages.length - 1)];

  // Only another store drops the selection: a detail mounts with one set.
  const shownAdapter = useRef(adapter);

  const reload = useCallback((): void => {
    if (!adapter) {
      return;
    }
    void listEntries(adapter).then((list) => {
      // A slower read of another store must not replace this one.
      if (shownAdapter.current === adapter) {
        setEntries(list);
      }
    });
  }, [adapter]);

  useEffect(() => {
    if (shownAdapter.current !== adapter) {
      shownAdapter.current = adapter;
      // In the shell, selecting nothing on the list closes the section.
      if (selectedKey !== null) {
        setSelectedKey(null);
      }
      // Only then: emptying the list on a plain reload would lose its scroll.
      setEntries(null);
    }
    reload();
  }, [reload, reloadKey]);

  const clearAll = (): void => {
    if (!adapter?.clear || !entries) {
      return;
    }
    confirmDestructive(
      `Clear ${adapter.name}?`,
      `All ${entries.length} keys will be removed.`,
      'Clear all',
      () => {
        void adapter.clear!()
          .catch(() => Alert.alert('Could not clear', adapter.name))
          .then(reload);
      },
    );
  };

  const setHeaderAction = useContext(HeaderActionContext);
  const clearable =
    selectedKey === null &&
    adapter?.clear !== undefined &&
    entries !== null &&
    entries.length > 0;
  const latestClearAll = useRef(clearAll);
  latestClearAll.current = clearAll;
  useLayoutEffect(() => {
    if (!setHeaderAction || !clearable) {
      return undefined;
    }
    setHeaderAction({
      label: 'Clear all',
      testID: 'inspector-storage-clear',
      onPress: () => latestClearAll.current(),
    });
    return () => setHeaderAction(null);
  }, [setHeaderAction, clearable]);

  const renderItem = useCallback<ListRenderItem<StorageEntrySummary>>(
    ({ item }) => (
      <StorageRow
        name={item.key}
        preview={item.preview}
        size={item.size}
        onSelect={setSelectedKey}
      />
    ),
    [setSelectedKey],
  );

  // The shell draws the title and search for this one.
  if (!adapter) {
    return (
      <View style={styles.fill}>
        <EmptyState message="No storage connected. Pass your store to InspectorRoot, e.g. storages={[asyncStorageAdapter(AsyncStorage)]} — or just storage={AsyncStorage}." />
      </View>
    );
  }

  if (selectedKey !== null) {
    return (
      <ScrollView
        style={styles.fill}
        contentContainerStyle={styles.detail}
        keyboardShouldPersistTaps="handled"
      >
        <StorageDetail
          key={selectedKey}
          adapter={adapter}
          name={selectedKey}
          onDeleted={() => setSelectedKey(null)}
          onChanged={reload}
        />
      </ScrollView>
    );
  }

  const query = search.trim().toLowerCase();
  const rows =
    entries?.filter(
      (entry) => query === '' || entry.key.toLowerCase().includes(query),
    ) ?? [];
  const totalSize = entries?.reduce((sum, entry) => sum + entry.size, 0) ?? 0;
  const shownIndex = Math.min(index, storages.length - 1);

  const head = placeHead(
    <View style={styles.head}>
      <View style={styles.titleRow}>
        <View style={styles.fill}>
          <LargeTitle
            title="Storage"
            subtitle={
              entries === null
                ? undefined
                : [
                    // The hub counts every store; this count is for one.
                    `${plural(entries.length, 'key')}${storages.length > 1 ? ` in ${adapter.name}` : ''}`,
                    formatSize(totalSize),
                  ].join(' · ')
            }
          />
        </View>
        {clearable && !setHeaderAction ? (
          <Pressable
            accessibilityRole="button"
            onPress={clearAll}
            style={styles.clear}
          >
            <Text style={styles.clearText}>Clear all</Text>
          </Pressable>
        ) : null}
      </View>
      {storages.length < 2 ? null : storages.length <= MAX_SEGMENTS ? (
        <SegmentSwitch
          testID="inspector-storage-store"
          segments={storages.map((store, i) => ({
            key: String(i),
            label: store.name,
          }))}
          value={String(shownIndex)}
          onChange={(key) => setIndex(Number(key))}
        />
      ) : (
        <View style={styles.chips}>
          {storages.map((store, i) => (
            <Pressable
              key={i}
              testID={`inspector-storage-store-${i}`}
              accessibilityRole="button"
              accessibilityState={{ selected: i === shownIndex }}
              onPress={() => setIndex(i)}
              style={[styles.chip, i === shownIndex && styles.chipActive]}
            >
              <Text
                style={[
                  styles.chipText,
                  i === shownIndex && styles.chipTextActive,
                ]}
              >
                {store.name}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {onSearchChange ? (
        <SearchField
          testID="inspector-storage-search"
          placeholder="Search keys…"
          value={search}
          onChangeText={onSearchChange}
        />
      ) : null}
    </View>,
  );

  return (
    <View style={styles.fill}>
      {head.above}
      <FlatList
        testID="inspector-storage-list"
        style={styles.fill}
        contentContainerStyle={styles.content}
        data={rows}
        keyExtractor={keyOf}
        initialNumToRender={20}
        keyboardShouldPersistTaps="handled"
        renderItem={renderItem}
        ItemSeparatorComponent={Separator}
        ListHeaderComponent={head.inside}
        ListEmptyComponent={
          <EmptyState
            message={
              entries === null
                ? 'Loading…'
                : entries.length === 0
                  ? 'This store is empty.'
                  : 'No keys match this search.'
            }
          />
        }
      />
    </View>
  );
}
