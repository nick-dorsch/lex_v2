import { Image } from 'expo-image';
import { ChartColumn, ChevronRight, Layers, Settings as SettingsIcon, WholeWord } from 'lucide-react-native';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { LEARNING_LANGUAGE } from '@/core/language';
import { listBooks, type Book } from '@/db/store';
import { coverageLabel, getCoverage } from '@/library/coverage';
import { getReviewCounts } from '@/review/store';
import { newPerDay } from '@/services/preferences';
import { lookForBackup, useBackupStatus } from '@/services/backup';
import { getDb } from '@/services/db';
import { dictionaryKey, installDictionary, isDictionaryInstalled, isDictionaryOutdated } from '@/services/dictionary';
import { importBook, type ImportStage } from '@/services/importBook';
import { loadSource, type ConfiguredSource } from '@/services/sources';
import type { RemoteBook } from '@/sources';
import { colors, fonts, radius, space, type } from '@/theme';
import { Button, IconButton, Notice } from '@/ui/controls';
import { ProgressLine } from '@/reader/components';

type Row =
  | { kind: 'heading'; title: string }
  | { kind: 'local'; book: Book }
  | { kind: 'remote'; book: RemoteBook };

const STAGE_LABEL: Record<ImportStage, string> = { downloading: 'Downloading…', reading: 'Reading book…', saving: 'Saving…' };

export default function Library() {
  const [books, setBooks] = useState<Book[]>([]);
  const [coverage, setCoverage] = useState<Map<number, number>>(new Map());
  const [remote, setRemote] = useState<RemoteBook[]>([]);
  const [source, setSource] = useState<ConfiguredSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState<{ due: number; fresh: number } | null>(null);
  const newCards = newPerDay.use();
  const [importing, setImporting] = useState<{ key: string; stage: ImportStage } | null>(null);
  const [dictionary, setDictionary] = useState<'installed' | 'outdated' | 'missing' | 'downloading'>(() =>
    isDictionaryInstalled(LEARNING_LANGUAGE) ? 'installed' : 'missing',
  );
  useEffect(() => {
    isDictionaryOutdated(LEARNING_LANGUAGE).then((outdated) => outdated && setDictionary((d) => (d === 'installed' ? 'outdated' : d)));
  }, []);

  async function downloadDictionary() {
    if (!source) return;
    setError(null);
    setDictionary('downloading');
    try {
      await installDictionary(source, LEARNING_LANGUAGE);
      if (await isDictionaryOutdated(LEARNING_LANGUAGE)) {
        setDictionary('outdated');
        setError(`The dictionary in your storage is an older one. Build it again and upload it as ${dictionaryKey(LEARNING_LANGUAGE, source.config.prefix)}.`);
      } else setDictionary('installed');
    } catch (e) {
      setDictionary(isDictionaryInstalled(LEARNING_LANGUAGE) ? 'outdated' : 'missing');
      setError(`Could not download the dictionary. Upload it to your storage as ${dictionaryKey(LEARNING_LANGUAGE, source.config.prefix)}.`);
    }
  }

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const db = await getDb();
      setBooks(await listBooks(db));
      setRevision(await getReviewCounts(db, LEARNING_LANGUAGE, { now: new Date(), dayStart: startOfDay(), newPerDay: newCards }));
      const configured = await loadSource();
      setSource(configured);
      // Not awaited, and after the other queries: the list does not wait for these figures.
      getCoverage(db).then(setCoverage, () => {});
      setRemote(configured ? await configured.source.list() : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the library.');
    } finally {
      setLoading(false);
    }
  }, [newCards]);

  // On a new install, a backup already in the storage is offered before anything is read.
  const backup = useBackupStatus();
  const [backupFound, setBackupFound] = useState(false);
  const untouched = backup != null && backup.connected && !backup.backedUpAt && !backup.etag;
  useEffect(() => {
    if (!untouched) return setBackupFound(false);
    let current = true;
    lookForBackup().then((found) => current && setBackupFound(found != null), () => {});
    return () => {
      current = false;
    };
  }, [untouched]);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  async function startImport(book: RemoteBook) {
    if (!source || importing) return;
    setError(null);
    setImporting({ key: book.key, stage: 'downloading' });
    try {
      const id = await importBook(source, book, (stage) => setImporting({ key: book.key, stage }));
      setBooks(await listBooks(await getDb()));
      router.push({ pathname: '/reader/[id]', params: { id: String(id) } });
    } catch (e) {
      setError(`Could not import “${book.title}”. ${e instanceof Error ? e.message : ''}`);
    } finally {
      setImporting(null);
    }
  }

  const importedKeys = new Set(books.map((b) => b.sourceKey));
  const available = remote.filter((b) => !importedKeys.has(b.key));
  const rows: Row[] = [
    ...(books.length ? [{ kind: 'heading', title: 'Reading' } as Row] : []),
    ...books.map((book): Row => ({ kind: 'local', book })),
    ...(available.length ? [{ kind: 'heading', title: source?.name ?? 'Available' } as Row] : []),
    ...available.map((book): Row => ({ kind: 'remote', book })),
  ];

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Text style={type.title}>Library</Text>
        <View style={styles.actions}>
          <IconButton icon={WholeWord} label="Words" onPress={() => router.push('/words')} />
          <IconButton icon={ChartColumn} label="Statistics" onPress={() => router.push('/stats')} />
          <IconButton icon={SettingsIcon} label="Settings" onPress={() => router.push('/settings')} />
        </View>
      </View>
      {error && (
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
          <Notice tone="error">{error}</Notice>
        </View>
      )}
      {source && dictionary !== 'installed' && (
        <View style={styles.banner}>
          <Text style={[type.muted, { flex: 1 }]}>
            {dictionary === 'outdated'
              ? 'Update the Spanish dictionary to have idioms and fixed expressions marked as you read.'
              : 'Download the Spanish dictionary to see definitions when you tap a word.'}
          </Text>
          <Button label={dictionary === 'downloading' ? 'Downloading' : dictionary === 'outdated' ? 'Update' : 'Download'} variant="secondary" busy={dictionary === 'downloading'} onPress={downloadDictionary} />
        </View>
      )}
      {backupFound && (
        <View style={styles.banner}>
          <Text style={[type.muted, { flex: 1 }]}>A backup of your words and progress is in your storage.</Text>
          <Button label="Restore" variant="secondary" onPress={() => router.push('/settings/backup')} />
        </View>
      )}
      {revision && revision.due + revision.fresh > 0 && (
        <Pressable onPress={() => router.push('/review')} android_ripple={{ color: 'rgba(255,255,255,0.08)' }} style={styles.revise}>
          <Layers size={22} color={colors.goldSoft} strokeWidth={1.75} />
          <View style={{ flex: 1 }}>
            <Text style={type.body}>Revise</Text>
            <Text style={type.muted}>
              {[revision.due && `${revision.due} due`, revision.fresh && `${revision.fresh} new`].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <ChevronRight size={20} color={colors.textSubtle} />
        </Pressable>
      )}
      {loading ? (
        <ActivityIndicator style={{ flex: 1 }} color={colors.gold} />
      ) : rows.length === 0 ? (
        <View style={styles.empty}>
          <Text style={[type.heading, { textAlign: 'center' }]}>{source ? 'No books found' : 'Connect your books'}</Text>
          <Text style={[type.muted, { textAlign: 'center' }]}>
            {source
              ? 'Add EPUB files to your bucket as Author/Title/book.epub, then pull down to refresh.'
              : 'Point Lex at the bucket where you keep your EPUBs.'}
          </Text>
          {!source && <Button label="Set up storage" onPress={() => router.push('/settings')} />}
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => (row.kind === 'heading' ? `h:${row.title}` : row.kind === 'local' ? `l:${row.book.id}` : `r:${row.book.key}`)}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} colors={[colors.gold]} progressBackgroundColor={colors.surface} />}
          renderItem={({ item }) => {
            if (item.kind === 'heading') return <Text style={[type.label, styles.heading]}>{item.title}</Text>;
            if (item.kind === 'local') {
              const { book } = item;
              const fraction = book.sentenceCount > 1 ? book.position / (book.sentenceCount - 1) : 0;
              const known = coverage.get(book.id);
              return (
                <BookRow
                  title={book.title}
                  author={book.author}
                  note={known == null ? undefined : coverageLabel(known)}
                  cover={book.coverPath}
                  onPress={() => router.push({ pathname: '/reader/[id]', params: { id: String(book.id) } })}
                  footer={
                    <View style={styles.progress}>
                      <View style={{ flex: 1 }}>
                        <ProgressLine fraction={fraction} />
                      </View>
                      <Text style={styles.percent}>{Math.round(fraction * 100)}%</Text>
                    </View>
                  }
                />
              );
            }
            const busy = importing?.key === item.book.key;
            return (
              <BookRow
                title={item.book.title}
                author={item.book.author}
                cover={null}
                dimmed={importing != null && !busy}
                onPress={() => startImport(item.book)}
                footer={
                  busy ? (
                    <View style={styles.progress}>
                      <ActivityIndicator size="small" color={colors.gold} />
                      <Text style={styles.stage}>{STAGE_LABEL[importing.stage]}</Text>
                    </View>
                  ) : (
                    <Text style={styles.stage}>Tap to add</Text>
                  )
                }
              />
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

function startOfDay(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function BookRow({
  title,
  author,
  note,
  cover,
  footer,
  dimmed,
  onPress,
}: {
  title: string;
  author: string | null;
  /** Shown at the end of the author's line. */
  note?: string;
  cover: string | null;
  footer: React.ReactNode;
  dimmed?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} android_ripple={{ color: 'rgba(255,255,255,0.06)' }} style={[styles.row, dimmed && { opacity: 0.5 }]}>
      {cover ? (
        <Image source={{ uri: cover }} style={styles.cover} contentFit="cover" />
      ) : (
        <View style={[styles.cover, styles.coverPlaceholder]}>
          <Text style={styles.coverInitial}>{title.slice(0, 1).toUpperCase()}</Text>
        </View>
      )}
      <View style={styles.rowText}>
        <Text style={styles.bookTitle} numberOfLines={2}>
          {title}
        </Text>
        <View style={styles.byline}>
          <Text style={[type.muted, { flex: 1 }]} numberOfLines={1}>
            {author ?? 'Unknown author'}
          </Text>
          {note && <Text style={styles.percent}>{note}</Text>}
        </View>
        <View style={{ flex: 1 }} />
        {footer}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  revise: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    marginHorizontal: space.lg,
    marginBottom: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: space.lg,
    paddingRight: space.sm,
    paddingVertical: space.sm,
  },
  actions: { flexDirection: 'row', gap: space.sm },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceStrong,
  },
  empty: { flex: 1, justifyContent: 'center', gap: space.md, padding: space.xxl },
  list: { paddingBottom: space.xxl },
  heading: { paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.sm },
  row: { flexDirection: 'row', gap: space.lg, paddingHorizontal: space.lg, paddingVertical: space.md },
  rowText: { flex: 1, gap: 2, paddingVertical: 2 },
  cover: { width: 64, height: 92, borderRadius: radius.sm, backgroundColor: '#3a2f26' },
  coverPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  coverInitial: { fontFamily: fonts.bold, fontSize: 24, color: colors.textSubtle },
  bookTitle: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 22, color: colors.text },
  byline: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  progress: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  percent: { fontFamily: fonts.regular, fontSize: 12, color: colors.textSubtle },
  stage: { fontFamily: fonts.regular, fontSize: 12, color: colors.goldSoft },
});
