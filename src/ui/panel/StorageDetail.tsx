import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';
import type { StorageInspectorAdapter } from '../../core/types';
import { formatSize, formatStorageValue } from '../../modules/storage';
import { Card } from './Card';
import { CardRow } from './CardRow';
import { CodeCard } from './CodeCard';
import { confirmDestructive } from './confirmDestructive';
import { CopyButton } from './CopyButton';
import { LargeTitle } from './LargeTitle';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';
import { themed } from './themed';
import { MONO } from './mono';

const useStyles = themed((t) => ({
  value: { marginTop: 16 },
  editor: { marginTop: 16, paddingHorizontal: 16, paddingVertical: 14 },
  input: {
    minHeight: 120,
    color: t.label,
    fontFamily: MONO,
    fontSize: 13,
    lineHeight: 19,
    padding: 0,
    textAlignVertical: 'top' as const,
  },
  actions: { flexDirection: 'row' as const, gap: 12, marginTop: 12 },
  cancel: { flexDirection: 'row' as const, marginTop: 12 },
  remove: { marginTop: 20 },
  loading: { color: t.secondary, fontSize: 15, marginTop: 16 },
  failure: { color: t.badText, fontSize: 15, lineHeight: 20, marginTop: 12 },
}));

const isJson = (raw: string): boolean => {
  if (!/^\s*[{[]/.test(raw)) {
    return false;
  }
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
};

/** One key: its value, editor and delete. */
export function StorageDetail({
  adapter,
  name,
  onDeleted,
  onChanged,
}: {
  adapter: StorageInspectorAdapter;
  name: string;
  onDeleted: () => void;
  onChanged: () => void;
}): ReactElement {
  const { styles } = useStyles();
  const [value, setValue] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void adapter
      .get(name)
      .catch(() => null)
      .then((raw) => {
        if (alive) {
          setValue(raw);
          setLoaded(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [adapter, name]);

  const [failure, setFailure] = useState<string | null>(null);

  const save = (): void => {
    if (draft === null) {
      return;
    }
    setFailure(null);
    // A failed write keeps the editor and its draft.
    void adapter.set(name, draft).then(
      () => {
        setValue(draft);
        setDraft(null);
        Keyboard.dismiss();
        onChanged();
      },
      () => setFailure('Could not save the value.'),
    );
  };

  const removeKey = (): void => {
    confirmDestructive('Delete key?', name, 'Delete', () => {
      setFailure(null);
      void adapter.remove(name).then(
        () => {
          onChanged();
          onDeleted();
        },
        () => setFailure('Could not delete the key.'),
      );
    });
  };

  const about = [
    adapter.name,
    value !== null ? formatSize(value.length) : null,
    value !== null && isJson(value) ? 'JSON' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <View>
      <LargeTitle title={name} subtitle={about} detail />
      {failure ? (
        <Text accessibilityRole="alert" style={styles.failure}>
          {failure}
        </Text>
      ) : null}
      {draft !== null ? (
        <>
          <Card style={styles.editor}>
            <TextInput
              style={styles.input}
              value={draft}
              onChangeText={setDraft}
              multiline
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Storage value editor"
            />
          </Card>
          <PrimaryButton label="Save" onPress={save} />
          <View style={styles.cancel}>
            <SecondaryButton
              label="Cancel"
              onPress={() => {
                Keyboard.dismiss();
                setFailure(null);
                setDraft(null);
              }}
            />
          </View>
        </>
      ) : !loaded ? (
        <Text style={styles.loading}>Loading…</Text>
      ) : (
        <>
          <View style={styles.value}>
            <CodeCard
              text={value === null ? '(missing)' : formatStorageValue(value)}
            />
          </View>
          <View style={styles.actions}>
            {value !== null ? (
              <CopyButton
                label="Copy"
                variant="secondary"
                getText={() => value}
              />
            ) : null}
            <SecondaryButton
              label="Edit"
              onPress={() => setDraft(value ?? '')}
            />
          </View>
          <Card style={styles.remove}>
            <CardRow
              title="Delete key"
              titleTone="bad"
              centered
              onPress={removeKey}
            />
          </Card>
        </>
      )}
    </View>
  );
}
