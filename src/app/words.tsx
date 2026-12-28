import { ArrowDownWideNarrow, ArrowLeft, ChevronDown, Search, X } from 'lucide-react-native';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { LEARNING_LANGUAGE } from '@/core/language';
import { listBooks, type Book, type WordStatus } from '@/db/store';
import { getDb } from '@/services/db';
import { colors, fonts, radius, space, type } from '@/theme';
import { IconButton, Notice } from '@/ui/controls';
import { BookPicker } from '@/words/BookPicker';
import type { WordFilter, WordRow, WordSort } from '@/words/store';
import { useWordList, type Glosses } from '@/words/useWordList';
import { STATUS_LABEL, WordItem } from '@/words/WordItem';

const TABS: WordFilter['status'][] = ['learning', 'known', 'seen', 'all'];
const SORT_LABEL: Record<WordSort, string> = { alphabetical: 'A–Z', recent: 'Recent', frequency: 'Frequent' };
const TYPING_MS = 250;

export default function Words() {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatusFilter] = useState<WordFilter['status']>('learning');
  const [books, setBooks] = useState<Book[]>([]);
  const [bookId, setBookId] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [expressions, setExpressions] = useState(false);
  const [sort, setSort] = useState<WordSort>('alphabetical');
  const [openWord, setOpenWord] = useState<string | null>(null);
  const [glosses] = useState<Glosses>(() => new Map());
  const listRef = useRef<FlatList<WordRow>>(null);

  const { rows, counts, failed, loadMore, setStatus } = useWordList({ search, status, bookId, expressions, sort });

  useEffect(() => {
    getDb()
      .then(listBooks)
      .then((all) => setBooks(all.filter((b) => b.language === LEARNING_LANGUAGE)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text), text ? TYPING_MS : 0);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    setOpenWord(null);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [search, status, bookId, expressions, sort]);

  const toggle = useCallback((word: string) => setOpenWord((current) => (current === word ? null : word)), []);
  const change = useCallback((word: string, to: WordStatus) => void setStatus(word, to).catch(() => {}), [setStatus]);
  const closePicker = useCallback(() => setPicking(false), []);

  const pickBook = (id: number | null) => {
    setBookId(id);
    if (id == null && sort === 'frequency') setSort('alphabetical');
    setPicking(false);
  };
  const sorts: WordSort[] = bookId == null ? ['alphabetical', 'recent'] : ['alphabetical', 'recent', 'frequency'];
  const nextSort = sorts[(sorts.indexOf(sort) + 1) % sorts.length];
  const book = books.find((b) => b.id === bookId);
  const count = (tab: WordFilter['status']) => counts && (tab === 'all' ? counts.learning + counts.known + counts.seen : counts[tab]);

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} label="Library" onPress={() => router.back()} />
        <Text style={type.title}>Words</Text>
      </View>

      {picking ? (
        <BookPicker books={books} current={bookId} onPick={pickBook} onClose={closePicker} />
      ) : (
        <>
          <View style={styles.filters}>
            <View style={styles.search}>
              <Search size={18} color={colors.textSubtle} strokeWidth={1.75} />
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="Search"
                accessibilityLabel="Search words"
                placeholderTextColor={colors.textSubtle}
                selectionColor={colors.gold}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                style={styles.input}
              />
              {text !== '' && <IconButton icon={X} label="Clear search" onPress={() => setText('')} />}
            </View>

            <View style={styles.tabs}>
              {TABS.map((tab) => (
                <Pressable
                  key={tab}
                  onPress={() => setStatusFilter(tab)}
                  accessibilityState={{ selected: tab === status }}
                  android_ripple={{ color: colors.buttonPressed }}
                  style={[styles.tab, tab === status && styles.tabActive]}>
                  <Text style={[styles.tabLabel, tab === status && { color: colors.onGold }]}>{tab === 'all' ? 'All' : STATUS_LABEL[tab]}</Text>
                  <Text style={[styles.tabCount, tab === status && { color: colors.onGold }]}>{count(tab)?.toLocaleString('en') ?? ' '}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.chips}>
              <Pressable
                onPress={() => {
                  Keyboard.dismiss();
                  setPicking(true);
                }}
                accessibilityLabel={`Words from ${book?.title ?? 'all books'}`}
                android_ripple={{ color: colors.buttonPressed }}
                style={[styles.chip, styles.bookChip, bookId != null && styles.chipActive]}>
                <Text style={[styles.chipLabel, { flexShrink: 1 }]} numberOfLines={1}>
                  {book?.title ?? 'All books'}
                </Text>
                <ChevronDown size={14} color={colors.textMuted} />
              </Pressable>
              <Pressable
                onPress={() => setExpressions((on) => !on)}
                accessibilityState={{ selected: expressions }}
                android_ripple={{ color: colors.buttonPressed }}
                style={[styles.chip, expressions && styles.chipActive]}>
                <Text style={styles.chipLabel}>Expressions</Text>
              </Pressable>
              <Pressable
                onPress={() => setSort(nextSort)}
                accessibilityLabel={`Sorted by ${SORT_LABEL[sort]}. Change to ${SORT_LABEL[nextSort]}`}
                android_ripple={{ color: colors.buttonPressed }}
                style={styles.chip}>
                <ArrowDownWideNarrow size={14} color={colors.textMuted} />
                <Text style={styles.chipLabel}>{SORT_LABEL[sort]}</Text>
              </Pressable>
            </View>
          </View>

          {failed ? (
            <View style={styles.failed}>
              <Notice tone="error">Your words could not be loaded.</Notice>
            </View>
          ) : !rows ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.gold} />
            </View>
          ) : (
            <FlatList
              ref={listRef}
              data={rows}
              extraData={openWord}
              keyExtractor={(row) => row.word}
              renderItem={({ item }) => (
                <WordItem row={item} open={item.word === openWord} glosses={glosses} onToggle={toggle} onStatus={change} />
              )}
              onEndReached={loadMore}
              onEndReachedThreshold={1.5}
              initialNumToRender={14}
              windowSize={7}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              ListEmptyComponent={
                <View style={styles.centered}>
                  <Text style={[type.muted, { textAlign: 'center' }]}>
                    {search || bookId != null || expressions ? 'No words match.' : 'No words here yet. They are added as you read.'}
                  </Text>
                </View>
              }
            />
          )}
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.sm, paddingVertical: space.sm },
  filters: {
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
    gap: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderStrong,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 46,
    paddingLeft: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  input: { flex: 1, paddingVertical: 0, fontFamily: fonts.regular, fontSize: 15, color: colors.text },
  tabs: { flexDirection: 'row', gap: space.sm },
  tab: { flex: 1, alignItems: 'center', paddingVertical: space.sm, borderRadius: radius.md, backgroundColor: colors.surface, overflow: 'hidden' },
  tabActive: { backgroundColor: colors.gold },
  tabLabel: { fontFamily: fonts.medium, fontSize: 13, color: colors.text },
  tabCount: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted, marginTop: 2 },
  chips: { flexDirection: 'row', gap: space.sm },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  bookChip: { flex: 1, justifyContent: 'space-between' },
  chipActive: { borderColor: colors.gold, backgroundColor: colors.tokenLearning },
  chipLabel: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  failed: { padding: space.lg },
  centered: { alignItems: 'center', padding: space.xxl },
});
