import { ArrowLeft } from 'lucide-react-native';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { LEARNING_LANGUAGE } from '@/core/language';
import { setWordStatus } from '@/db/store';
import { lookup, type DictionaryResult } from '@/dictionary';
import { DictionaryBody } from '@/reader/HintBody';
import { occurrences } from '@/review/anki';
import { describeWait, GRADES, schedule, type Grade } from '@/review/schedule';
import { getExample, getLatestHint, getReviewQueue, indexBooks, recordReview, type ReviewCard } from '@/review/store';
import { getDb } from '@/services/db';
import { getDictionary } from '@/services/dictionary';
import { newPerDay } from '@/services/preferences';
import { colors, fonts, radius, space, type } from '@/theme';
import { Button, IconButton } from '@/ui/controls';

/** What the back of a card shows, loaded when the card comes up. */
interface Detail {
  example: { text: string; bookTitle: string } | null;
  dictionary: DictionaryResult | null;
  dictionaryInstalled: boolean;
  hint: string | null;
}

const GRADE_LABEL: Record<Grade, string> = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' };
/** A card answered "again" or "hard" before it is learned comes back after this many others. */
const REPEAT_AFTER = 6;

export default function Review() {
  const perDay = newPerDay.use();
  const [queue, setQueue] = useState<ReviewCard[] | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [answered, setAnswered] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const db = await getDb();
      await indexBooks(db);
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const { due, fresh } = await getReviewQueue(db, LEARNING_LANGUAGE, { now: new Date(), dayStart, newPerDay: perDay });
      if (live) setQueue([...due, ...fresh]);
    })();
    return () => {
      live = false;
    };
  }, [perDay]);

  const card = queue?.[0];
  const word = card?.word;
  useEffect(() => {
    setDetail(null);
    if (!word) return;
    let live = true;
    (async () => {
      const db = await getDb();
      const dictionaryDb = await getDictionary(LEARNING_LANGUAGE).catch(() => null);
      const [example, dictionary, hint] = await Promise.all([
        getExample(db, LEARNING_LANGUAGE, word),
        dictionaryDb ? lookup(dictionaryDb, word).catch(() => null) : null,
        getLatestHint(db, LEARNING_LANGUAGE, word),
      ]);
      if (live) setDetail({ example, dictionary, dictionaryInstalled: dictionaryDb != null, hint });
    })();
    return () => {
      live = false;
    };
  }, [word]);

  /** Moves on from the card in front, optionally bringing it back later in this session. */
  const advance = (again?: ReviewCard) => {
    setQueue((q) => {
      const rest = (q ?? []).slice(1);
      if (again) rest.splice(Math.min(rest.length, REPEAT_AFTER), 0, again);
      return rest;
    });
    setRevealed(false);
    setAnswered((n) => n + 1);
  };

  async function answer(grade: Grade) {
    if (!card || busy.current) return;
    busy.current = true;
    try {
      const { dueInMinutes, ...next } = schedule(card.state, grade);
      const now = new Date();
      await recordReview(await getDb(), LEARNING_LANGUAGE, card.word, next, new Date(now.getTime() + dueInMinutes * 60_000), now);
      advance(next.interval === 0 ? { ...card, state: next } : undefined);
    } finally {
      busy.current = false;
    }
  }

  async function markKnown() {
    if (!card || busy.current) return;
    busy.current = true;
    try {
      await setWordStatus(await getDb(), LEARNING_LANGUAGE, card.word, 'known');
      advance();
    } finally {
      busy.current = false;
    }
  }

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} label="Library" onPress={() => router.back()} />
        <Text style={[type.title, { flex: 1 }]}>Revise</Text>
        {queue && queue.length > 0 && <Text style={styles.left}>{queue.length} left</Text>}
      </View>

      {!queue ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.gold} />
          <Text style={type.muted}>Preparing your words…</Text>
        </View>
      ) : !card ? (
        <View style={styles.centered}>
          <Text style={[type.heading, { textAlign: 'center' }]}>{answered > 0 ? 'Done for now' : 'Nothing to revise'}</Text>
          <Text style={[type.muted, { textAlign: 'center' }]}>
            {answered > 0
              ? 'Cards come back when they are due, and more new words are added tomorrow.'
              : 'Words you tap while reading are added here. Cards you have revised come back when they are due.'}
          </Text>
          <Button label="Back to the library" variant="secondary" onPress={() => router.back()} />
        </View>
      ) : (
        <>
          <View style={styles.card}>
            <ScrollView key={`${card.word}:${answered}`} contentContainerStyle={styles.cardContent}>
              <Pressable onPress={() => setRevealed(true)} disabled={revealed} style={styles.touch}>
                <Text style={styles.word}>{card.word}</Text>
                {detail?.example && <Example text={detail.example.text} word={card.word} book={detail.example.bookTitle} />}
                {card.frequency > 0 && (
                  <Text style={styles.frequency}>
                    {card.frequency === 1 ? 'Once' : `${card.frequency} times`} in your books
                  </Text>
                )}
                {revealed && detail && (
                  <>
                    <View style={styles.divider} />
                    <DictionaryBody dictionary={detail.dictionary} installed={detail.dictionaryInstalled} />
                    {detail.hint && (
                      <>
                        <View style={styles.divider} />
                        <Text style={[type.label, { marginBottom: space.sm }]}>From your reading</Text>
                        <Text style={styles.hint}>{detail.hint}</Text>
                      </>
                    )}
                  </>
                )}
              </Pressable>
            </ScrollView>
          </View>

          <View style={styles.footer}>
            {revealed ? (
              <>
                <View style={styles.grades}>
                  {GRADES.map((grade) => (
                    <Pressable
                      key={grade}
                      onPress={() => answer(grade)}
                      android_ripple={{ color: colors.buttonPressed }}
                      style={[styles.grade, grade === 'good' && styles.gradeGood]}>
                      <Text style={[styles.gradeLabel, grade === 'good' && { color: colors.onGold }]}>{GRADE_LABEL[grade]}</Text>
                      <Text style={[styles.gradeWait, grade === 'good' && { color: colors.onGold }]}>
                        {describeWait(schedule(card.state, grade).dueInMinutes)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.known} onPress={markKnown}>
                  I know this word
                </Text>
              </>
            ) : (
              <Button label="Show answer" onPress={() => setRevealed(true)} />
            )}
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

/** A sentence from a book with the word picked out. */
function Example({ text, word, book }: { text: string; word: string; book: string }) {
  const parts: { text: string; marked: boolean }[] = [];
  let at = 0;
  for (const [start, end] of occurrences(text, word)) {
    parts.push({ text: text.slice(at, start), marked: false }, { text: text.slice(start, end), marked: true });
    at = end;
  }
  parts.push({ text: text.slice(at), marked: false });
  return (
    <View style={styles.example}>
      <Text style={styles.sentence}>
        {parts.map((part, i) => (
          <Text key={i} style={part.marked && styles.marked}>
            {part.text}
          </Text>
        ))}
      </Text>
      <Text style={styles.book}>{book}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.sm, paddingVertical: space.sm },
  left: { fontFamily: fonts.regular, fontSize: 12, letterSpacing: 0.4, color: colors.textSubtle, paddingRight: space.md },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg, padding: space.xxl },
  card: {
    flex: 1,
    marginHorizontal: space.md,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    overflow: 'hidden',
  },
  cardContent: { flexGrow: 1 },
  touch: { flexGrow: 1, padding: space.lg },
  word: { marginBottom: space.md, fontFamily: fonts.bold, fontSize: 32, lineHeight: 46, color: colors.goldSoft },
  example: { gap: space.xs },
  sentence: { fontFamily: fonts.regular, fontSize: 18, lineHeight: 30, color: colors.textMuted },
  marked: { fontFamily: fonts.bold, color: colors.text },
  book: { fontFamily: fonts.italic, fontSize: 12, color: colors.textSubtle },
  frequency: { marginTop: space.md, fontFamily: fonts.regular, fontSize: 12, color: colors.textSubtle },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.borderStrong, marginVertical: space.lg },
  hint: { ...type.body, fontSize: 16, lineHeight: 26 },
  footer: { padding: space.md, gap: space.md },
  grades: { flexDirection: 'row', gap: space.sm },
  grade: { flex: 1, alignItems: 'center', paddingVertical: space.md, borderRadius: radius.md, backgroundColor: colors.button, overflow: 'hidden' },
  gradeGood: { backgroundColor: colors.gold },
  gradeLabel: { fontFamily: fonts.medium, fontSize: 14, color: colors.text },
  gradeWait: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted, marginTop: 2 },
  known: { ...type.muted, textAlign: 'center', paddingVertical: space.sm, color: colors.goldSoft },
});
