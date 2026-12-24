import { ArrowLeft, ChevronUp } from 'lucide-react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SectionPicker } from '@/reader/SectionPicker';
import { ProgressLine, SentenceTokens } from '@/reader/components';
import { useReader } from '@/reader/useReader';
import { WordCard } from '@/reader/WordCard';
import { colors, fonts, space, type } from '@/theme';
import { IconButton } from '@/ui/controls';

const SWIPE_DISTANCE = 48;
const SWIPE_VELOCITY = 600;
/** How far a sentence slides, fading as it goes, when it leaves or arrives. */
const TRAVEL = 40;

export default function Reader() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const reader = useReader(Number(id));
  const { state, hint, selectedToken } = reader;
  const [choosingSection, setChoosingSection] = useState(false);

  // The sentence follows the finger a little, slides away in the direction of travel, and the
  // next one arrives from the opposite edge.
  const drag = useRef(new Animated.Value(0)).current;
  const readerRef = useRef(reader);
  readerRef.current = reader;

  const swipe = useMemo(() => {
    const to = (toValue: number, duration: number) =>
      new Promise<void>((done) => Animated.timing(drag, { toValue, duration, useNativeDriver: true }).start(() => done()));
    const settle = () => Animated.timing(drag, { toValue: 0, duration: 90, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    let busy = false;
    return Gesture.Pan()
      .runOnJS(true)
      .activeOffsetY([-12, 12])
      .failOffsetX([-24, 24])
      .onUpdate((e) => {
        if (!busy) drag.setValue(e.translationY * 0.35);
      })
      .onEnd(async (e) => {
        if (busy) return;
        const up = e.translationY < -SWIPE_DISTANCE || e.velocityY < -SWIPE_VELOCITY;
        const down = e.translationY > SWIPE_DISTANCE || e.velocityY > SWIPE_VELOCITY;
        const r = readerRef.current;
        // Swiping up scrolls the page forward, as when reading a page of text.
        const canMove = up ? r.canNext : down ? r.canPrevious : false;
        if (!canMove) return settle();
        busy = true;
        await to(up ? -TRAVEL : TRAVEL, 50);
        await (up ? r.next() : r.previous());
        drag.setValue(up ? TRAVEL : -TRAVEL);
        busy = false;
        settle();
      })
      .onFinalize((_e, success) => {
        if (!success && !busy) settle();
      });
  }, [drag]);

  if (reader.missing) {
    return (
      <SafeAreaView style={[styles.screen, styles.centered]}>
        <Text style={type.muted}>This book is no longer available.</Text>
      </SafeAreaView>
    );
  }
  if (!state) {
    return (
      <SafeAreaView style={[styles.screen, styles.centered]}>
        <ActivityIndicator color={colors.gold} />
      </SafeAreaView>
    );
  }

  const { book, section } = state;
  const long = state.shown.reduce((n, s) => n + s.text.length, 0);
  const sentenceScale = long > 700 ? 0.62 : long > 450 ? 0.74 : long > 280 ? 0.86 : 1;
  const opacity = drag.interpolate({ inputRange: [-TRAVEL, 0, TRAVEL], outputRange: [0, 1, 0], extrapolate: 'clamp' });
  const selectedStatus = selectedToken?.normalized ? state.statuses.get(selectedToken.normalized) : undefined;

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} label="Library" onPress={() => router.back()} />
        <View style={styles.headerTitle}>
          <Text style={styles.title} numberOfLines={1}>
            {book.title}
          </Text>
          <Text style={styles.author} numberOfLines={1}>
            {book.author ?? 'Unknown author'}
          </Text>
        </View>
        <View style={styles.counts}>
          <Count label="L" value={state.counts.learning} />
          <Count label="K" value={state.counts.known} />
        </View>
      </View>
      <ProgressLine fraction={book.sentenceCount > 1 ? state.position / (book.sentenceCount - 1) : 1} />

      <View style={styles.page}>
        <GestureDetector gesture={swipe}>
          <Animated.View style={[styles.sentence, { opacity, transform: [{ translateY: drag }] }]}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.sentenceContent}>
              {state.blocks.map((block) => (
                <SentenceTokens
                  key={block.offset}
                  tokens={block.tokens}
                  indexOffset={block.offset}
                  statuses={state.statuses}
                  selected={reader.selected}
                  onSelect={reader.select}
                  scale={sentenceScale}
                />
              ))}
            </ScrollView>
          </Animated.View>
        </GestureDetector>
        {selectedToken && hint && (
          <WordCard
            key={reader.selected}
            word={selectedToken.text}
            hint={hint}
            status={selectedStatus}
            onClose={reader.deselect}
            onMark={reader.markSelected}
          />
        )}
        {choosingSection && (
          <SectionPicker
            sections={state.sections}
            labels={state.labels}
            current={section.idx}
            onClose={() => setChoosingSection(false)}
            onPick={(idx) => {
              setChoosingSection(false);
              reader.jumpToSection(idx);
            }}
          />
        )}
      </View>

      <ProgressLine fraction={section.sentenceCount > 1 ? (state.position - section.firstSentence) / (section.sentenceCount - 1) : 1} />
      <Pressable
        onPress={() => {
          reader.deselect();
          setChoosingSection((open) => !open);
        }}
        accessibilityLabel="Chapters"
        android_ripple={{ color: 'rgba(255,255,255,0.08)' }}
        style={styles.footer}>
        <Text style={styles.section} numberOfLines={1}>
          {state.labels[section.idx]}
        </Text>
        <ChevronUp size={16} color={colors.textSubtle} />
      </Pressable>
    </SafeAreaView>
  );
}

/** A vocabulary total that flashes gold and swells for a moment whenever it goes up. */
function Count({ label, value }: { label: string; value: number }) {
  const flash = useRef(new Animated.Value(0)).current;
  const previous = useRef(value);
  useEffect(() => {
    if (value > previous.current) {
      flash.setValue(1);
      Animated.timing(flash, { toValue: 0, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
    }
    previous.current = value;
  }, [value, flash]);
  return (
    <Animated.Text
      style={[
        styles.count,
        {
          color: flash.interpolate({ inputRange: [0, 1], outputRange: [colors.textSubtle, colors.goldSoft] }),
          transform: [{ scale: flash.interpolate({ inputRange: [0, 1], outputRange: [1, 1.3] }) }],
        },
      ]}>
      <Text style={{ fontFamily: fonts.bold }}>{label}</Text> {value}
    </Animated.Text>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  centered: { alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.sm, paddingVertical: space.sm },
  headerTitle: { flex: 1 },
  title: { fontFamily: fonts.regular, fontSize: 16, color: colors.text },
  author: { fontFamily: fonts.regular, fontSize: 11, color: colors.textSubtle, marginTop: 1 },
  counts: { flexDirection: 'row', gap: space.md, paddingRight: space.sm },
  count: { fontFamily: fonts.regular, fontSize: 12, letterSpacing: 0.4, color: colors.textSubtle },
  page: { flex: 1 },
  sentence: { flex: 1, paddingHorizontal: space.xl },
  sentenceContent: { flexGrow: 1, justifyContent: 'center', gap: space.lg, paddingVertical: space.xxl },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md },
  section: { flexShrink: 1, fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
});
