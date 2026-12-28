import { Maximize2 } from 'lucide-react-native';
import { useEffect, useRef } from 'react';
import { Animated, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';

import type { DictionaryEntry } from '@/dictionary';
import { colors, fonts, radius, space } from '@/theme';

import type { HintState } from './useReader';

const MAX_LINES = 3;
const MAX_SENSES = 3;

/**
 * A word's dictionary meanings in brief, shown just above the word so that a quick
 * look does not take the reader away from the text. Touching it opens the full card.
 */
export function WordNote({
  word,
  hint,
  place,
  maxHeight,
  onOpen,
  onClose,
}: {
  word: string;
  hint: HintState;
  /** The edge of the page the note is held from, and how much room it has. */
  place: { top: number } | { bottom: number };
  maxHeight: number;
  onOpen: () => void;
  onClose: () => void;
}) {
  const shown = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(shown, { toValue: 1, duration: 120, useNativeDriver: true }).start();
  }, [shown]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  const { dictionary } = hint;
  const lines: { note?: string; entry: DictionaryEntry }[] = dictionary
    ? [
        ...dictionary.entries.map((entry) => ({ entry })),
        ...dictionary.formOf.flatMap((form) => form.entries.map((entry, i) => ({ note: i === 0 ? form.descriptions[0] : undefined, entry }))),
      ].slice(0, MAX_LINES)
    : [];

  return (
    <Animated.View style={[styles.note, { ...place, maxHeight, opacity: shown }]}>
      <Pressable onPress={onOpen} accessibilityLabel={`More about ${word}`} android_ripple={{ color: 'rgba(255,255,255,0.06)' }} style={styles.touch}>
        <View style={styles.lines}>
          {dictionary === undefined ? null : lines.length === 0 ? (
            <Text style={styles.subtle}>
              {hint.dictionaryInstalled ? 'No dictionary entry. Tap for a hint.' : 'Dictionary not installed. Tap for a hint.'}
            </Text>
          ) : (
            lines.map(({ note, entry }, i) => (
              <View key={i}>
                {note ? (
                  <Text style={styles.description} numberOfLines={1}>
                    {note}
                  </Text>
                ) : null}
                <Text style={styles.gloss} numberOfLines={2}>
                  <Text style={styles.headword}>{entry.headword}</Text>
                  <Text style={styles.pos}>{`  ${[entry.pos, entry.gender].filter(Boolean).join(' · ')}  `}</Text>
                  {entry.senses
                    .slice(0, MAX_SENSES)
                    .map((s) => s.gloss)
                    .join('; ')}
                </Text>
              </View>
            ))
          )}
        </View>
        <Maximize2 size={14} color={colors.textSubtle} style={styles.more} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  note: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    backgroundColor: colors.bg,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    elevation: 6,
    overflow: 'hidden',
  },
  touch: { flexDirection: 'row', gap: space.sm, paddingVertical: space.md, paddingHorizontal: space.md, minHeight: 48 },
  lines: { flex: 1, gap: space.xs },
  more: { marginTop: 5 },
  headword: { fontFamily: fonts.bold, fontSize: 16, color: colors.text },
  pos: { fontFamily: fonts.italic, fontSize: 12, color: colors.textSubtle },
  description: { fontFamily: fonts.italic, fontSize: 12, lineHeight: 18, color: colors.goldSoft },
  gloss: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 23, color: colors.textMuted },
  subtle: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.textSubtle },
});
