import { ArrowLeft, ChevronUp } from 'lucide-react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import type { GestureResponderEvent, HostInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SectionPicker } from '@/reader/SectionPicker';
import { ProgressLine, SentenceTokens, StatusButtons } from '@/reader/components';
import { nearestBox, type Box } from '@/reader/nearest';
import { SentenceCard } from '@/reader/SentenceCard';
import { NEIGHBOURS, useReader, type ReaderGroup } from '@/reader/useReader';
import { WordCard } from '@/reader/WordCard';
import { WordNote } from '@/reader/WordNote';
import { fontScale as fontScalePreference } from '@/services/preferences';
import { colors, fonts, space, type } from '@/theme';
import { IconButton } from '@/ui/controls';

const SWIPE_DISTANCE = 48;
const SWIPE_VELOCITY = 600;
/** Finger travel that carries the page a whole step. */
const DRAG_STEP = 180;
/** Sentences waiting above and below the one being read: smaller and dimmer. */
const BACK_SCALE = 0.72;
const BACK_OPACITY = 0.36;
/** Each sentence further from the one being read is this much fainter than the last. */
const BACK_FADE = 0.82;
/** Space around the group being read, and between the dimmed ones. */
const FOCUS_GAP = 30;
const BACK_GAP = 18;
const PAGE_MARGIN = 24;
/** A section's opening short enough to be a heading is set larger than the text under it. */
const HEADING_SCALE = 1.3;
const HEADING_CHARS = 60;
/** The dictionary note sits this far above its word, or under it when there is less room than this above. */
const NOTE_GAP = 8;
const NOTE_MIN = 110;
const BUTTONS_HEIGHT = 84;
/** A long press this far above or below the text being read still counts as on it. */
const HOLD_REACH = 20;

export default function Reader() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const reader = useReader(Number(id));
  const { state, hint, subject } = reader;
  const [choosingSection, setChoosingSection] = useState(false);
  const textScale = fontScalePreference.use();
  const [pageHeight, setPageHeight] = useState(0);
  /** Full-size height of each group on the page, by its first sentence. */
  const [heights, setHeights] = useState<Record<number, number>>({});
  /** Where the tapped word is on the page, for placing the dictionary note. */
  const [anchor, setAnchor] = useState<{ index: number; top: number; bottom: number } | null>(null);
  const pageView = useRef<HostInstance>(null);
  /** The pieces of the text being read, by first token, for finding the sentence under a long press. */
  const clusters = useRef(new Map<number, HostInstance>()).current;

  // Where the page is, in slots: it follows the finger and comes to rest on the slot of the
  // group being read. Every group derives its place, size and brightness from this one value,
  // so a dimmed sentence grows into focus as the focused one shrinks away.
  const page = useRef(new Animated.Value(0)).current;
  const resting = useRef(0);
  const readerRef = useRef(reader);
  readerRef.current = reader;

  const slot = state?.slot;
  useLayoutEffect(() => {
    // A swipe has already brought the page here; anything else (a jump) moves it at once.
    if (slot != null && slot !== resting.current) {
      resting.current = slot;
      page.setValue(slot);
    }
  }, [slot, page]);

  const swipe = useMemo(() => {
    const to = (toValue: number, duration: number) =>
      new Promise<void>((done) =>
        Animated.timing(page, { toValue, duration, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(() => done()),
      );
    let busy = false;
    // The finger that opened a translation may still be down: moving it must not swipe the page behind.
    const held = () => readerRef.current.sentence != null;
    return Gesture.Pan()
      .runOnJS(true)
      .activeOffsetY([-12, 12])
      .failOffsetX([-24, 24])
      // A swipe puts away the dictionary note, wherever on the page it starts.
      .onStart(() => {
        if (!held()) readerRef.current.deselect();
      })
      .onUpdate((e) => {
        if (busy || held()) return;
        const r = readerRef.current;
        let steps = Math.max(-1, Math.min(1, -e.translationY / DRAG_STEP));
        // With nowhere to go, the page gives a little and no more.
        if ((steps > 0 && !r.canNext) || (steps < 0 && !r.canPrevious)) steps *= 0.15;
        page.setValue(resting.current + steps);
      })
      .onEnd(async (e) => {
        if (busy || held()) return;
        const up = e.translationY < -SWIPE_DISTANCE || e.velocityY < -SWIPE_VELOCITY;
        const down = e.translationY > SWIPE_DISTANCE || e.velocityY > SWIPE_VELOCITY;
        const r = readerRef.current;
        // Swiping up scrolls the page forward, as when reading a page of text.
        const canMove = up ? r.canNext : down ? r.canPrevious : false;
        if (!canMove) return void to(resting.current, 120);
        busy = true;
        const from = resting.current;
        resting.current = from + (up ? 1 : -1);
        await to(resting.current, 150);
        const moved = await (up ? r.next() : r.previous());
        if (!moved) {
          resting.current = from;
          await to(from, 120);
        }
        busy = false;
      })
      .onFinalize((_e, success) => {
        if (!success && !busy) to(resting.current, 120);
      });
  }, [page]);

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

  /** A long press beside the words: translates the sentence it is nearest to. */
  const holdPage = async (e: GestureResponderEvent) => {
    const { pageX, pageY } = e.nativeEvent;
    const boxes = await Promise.all(
      [...clusters].map(
        ([index, view]) =>
          new Promise<Box>((done) =>
            view.measure((_x, _y, width, height, left, top) => done({ index, left, top, right: left + width, bottom: top + height })),
          ),
      ),
    );
    const index = nearestBox(pageX, pageY, boxes, HOLD_REACH);
    // Away from the text it is a touch on the empty page, however long it lasts.
    if (index == null) reader.deselect();
    else reader.translate(index);
  };

  const { book, section } = state;
  const selectedStatus = subject ? state.statuses.get(subject.key) : undefined;
  // The dictionary note sits just above the tapped word, leaving the text after it clear.
  const word = anchor && anchor.index === reader.selected ? anchor : null;
  const above = word != null && word.top - NOTE_GAP - space.sm >= NOTE_MIN;
  const note = !word
    ? null
    : above
      ? { place: { bottom: pageHeight - word.top + NOTE_GAP }, maxHeight: word.top - NOTE_GAP - space.sm }
      : { place: { top: word.bottom + NOTE_GAP }, maxHeight: Math.max(NOTE_MIN, pageHeight - BUTTONS_HEIGHT - word.bottom - NOTE_GAP) };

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
          <View ref={pageView} style={styles.page}>
            <Pressable style={styles.groups} onPress={reader.deselect} onLongPress={holdPage} onLayout={(e) => setPageHeight(e.nativeEvent.layout.height)}>
              {state.groups.map((group, n) => (
                <Animated.View
                  key={group.start}
                  pointerEvents={group.offset === 0 ? 'auto' : 'none'}
                  onLayout={(e) => {
                    const height = e.nativeEvent.layout.height;
                    setHeights((prev) => {
                      if (prev[group.start] === height) return prev;
                      // Groups that have left the page are forgotten.
                      const next: Record<number, number> = { [group.start]: height };
                      for (const g of readerRef.current.state?.groups ?? []) if (g.start in prev && g.start !== group.start) next[g.start] = prev[g.start];
                      return next;
                    });
                  }}
                  style={[styles.group, placement(state.groups, n, state.slot, heights, pageHeight, page)]}>
                  {group.blocks.map((block) => (
                    <SentenceTokens
                      key={block.offset}
                      tokens={block.tokens}
                      indexOffset={block.offset}
                      statuses={state.statuses}
                      idioms={group.idioms}
                      selected={group.offset === 0 ? reader.selected : null}
                      // A second tap on the word opens its full card, as tapping the note does.
                      onSelect={(index, view) => {
                        if (index === reader.selected) return reader.expand();
                        pageView.current?.measureInWindow((_x, pageTop) =>
                          view.measureInWindow((_wx, top, _w, height) => setAnchor({ index, top: top - pageTop, bottom: top - pageTop + height })),
                        );
                        reader.select(index);
                      }}
                      onHold={reader.translate}
                      onCluster={
                        group.offset === 0
                          ? (index, view) => {
                              if (view) clusters.set(index, view);
                              else clusters.delete(index);
                            }
                          : undefined
                      }
                      scale={fontScale(group.chars) * textScale * (group.heading && group.chars <= HEADING_CHARS ? HEADING_SCALE : 1)}
                      heading={group.heading}
                    />
                  ))}
                </Animated.View>
              ))}
            </Pressable>
          {subject && hint && note && !reader.expanded && (
            <>
              <WordNote
                key={reader.selected}
                word={subject.title}
                hint={hint}
                place={note.place}
                maxHeight={note.maxHeight}
                onOpen={reader.expand}
                onClose={reader.deselect}
              />
              <View style={styles.buttons}>
                <StatusButtons status={selectedStatus} onLearning={() => reader.markSelected('learning')} onKnown={() => reader.markSelected('known')} />
              </View>
            </>
          )}
          </View>
        </GestureDetector>
        {subject && hint && reader.expanded && (
          <WordCard
            key={subject.key}
            word={subject.title}
            hint={hint}
            status={selectedStatus}
            parts={subject.parts}
            onPart={(index) => reader.select(index, true)}
            onClose={reader.deselect}
            onMark={reader.markSelected}
          />
        )}
        {reader.sentence && <SentenceCard sentence={reader.sentence} onClose={reader.deselect} />}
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

/** Very long sentences are set in smaller type so they fit the screen. */
const fontScale = (chars: number) => (chars > 700 ? 0.62 : chars > 450 ? 0.74 : chars > 280 ? 0.86 : 1);

/**
 * Where group `n` sits for each place the page can be near it: centred and full size when the
 * page rests on it, small and dim above or below when another group has the focus, fainter the
 * further away it is, and gone at the far end. Nothing shows across a chapter break: the last
 * sentence of a chapter has an empty page under it, and the next chapter's heading appears only
 * when swiped to, with the chapter before it gone. Groups are laid out at full size and scaled, never re-set in smaller type, so
 * their lines do not re-wrap as they change size.
 */
function placement(
  groups: ReaderGroup[],
  n: number,
  slot: number,
  heights: Record<number, number>,
  pageHeight: number,
  page: Animated.Value,
) {
  const own = heights[groups[n].start];
  if (own == null || pageHeight === 0) return { opacity: 0 };
  // A neighbour not on the page or not measured yet is taken to be like this group.
  const height = (m: number) => (groups[m] && heights[groups[m].start]) || own;
  /** Shrinks a group taller than the page so that it still fits when in focus. */
  const fit = (m: number) => Math.min(1, (pageHeight - 2 * PAGE_MARGIN) / height(m));
  const back = (m: number) => height(m) * fit(m) * BACK_SCALE;
  const centre = (focus: number) => {
    if (focus === n) return pageHeight / 2;
    const step = focus > n ? 1 : -1;
    let distance = (height(focus) * fit(focus)) / 2 + FOCUS_GAP + back(n) / 2;
    for (let m = n + step; m !== focus; m += step) distance += back(m) + BACK_GAP;
    return pageHeight / 2 - step * distance;
  };
  const at = slot + groups[n].offset;
  const steps = Array.from({ length: 2 * NEIGHBOURS + 1 }, (_, i) => i - NEIGHBOURS);
  const small = fit(n) * BACK_SCALE;
  const along = (value: (away: number) => number) =>
    page.interpolate({ inputRange: steps.map((d) => at + d), outputRange: steps.map(value), extrapolate: 'clamp' });
  return {
    opacity: along((d) => {
      if (d === 0) return 1;
      const focus = groups[n + d];
      if (Math.abs(d) >= NEIGHBOURS || (focus && focus.section !== groups[n].section)) return 0;
      return BACK_OPACITY * BACK_FADE ** (Math.abs(d) - 1);
    }),
    transform: [{ translateY: along((d) => centre(n + d) - own / 2) }, { scale: along((d) => (d === 0 ? fit(n) : small)) }],
  };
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
  groups: { flex: 1, overflow: 'hidden' },
  // Scaled about the left edge of the text, so dimmed sentences keep the same left margin.
  group: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: space.xl, gap: space.lg, transformOrigin: [space.xl, '50%', 0] },
  // Where the full card has them: its margin and its footer's padding in from the edges.
  buttons: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.md * 2, paddingBottom: space.md * 2, paddingTop: space.md, backgroundColor: colors.bg },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md },
  section: { flexShrink: 1, fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
});
