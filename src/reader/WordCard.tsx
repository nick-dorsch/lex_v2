import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { WordStatus } from '@/db/store';
import { colors, fonts, radius, space } from '@/theme';

import { StatusButtons } from './components';
import { FullCard } from './FullCard';
import { HintBody } from './HintBody';
import type { HintState } from './useReader';

/**
 * Covers the reading area while a word or an expression is selected: its dictionary entry and hint,
 * with the Learning / Known choice pinned at the bottom. A touch anywhere on it, the back button,
 * or choosing a status dismisses it; dragging still scrolls a long entry.
 */
export function WordCard({
  word,
  hint,
  status,
  parts,
  onPart,
  onClose,
  onMark,
}: {
  word: string;
  hint: HintState;
  status: WordStatus | undefined;
  /** For an expression: its words in the sentence. Touching one opens that word's own card. */
  parts?: { index: number; text: string }[];
  onPart?: (index: number) => void;
  onClose: () => void;
  onMark: (status: WordStatus) => void;
}) {
  return (
    <FullCard
      onClose={onClose}
      footer={<StatusButtons status={status} onLearning={() => onMark('learning')} onKnown={() => onMark('known')} />}>
      <Text style={styles.word}>{word}</Text>
      {parts && (
        <View style={styles.parts}>
          {parts.map((part) => (
            <Pressable
              key={part.index}
              onPress={() => onPart?.(part.index)}
              accessibilityLabel={`About the word ${part.text}`}
              android_ripple={{ color: colors.buttonPressed }}
              style={styles.part}>
              <Text style={styles.partText}>{part.text}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <HintBody hint={hint} />
    </FullCard>
  );
}

const styles = StyleSheet.create({
  word: { marginBottom: space.sm, fontFamily: fonts.bold, fontSize: 28, lineHeight: 40, color: colors.goldSoft },
  parts: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.md },
  part: { paddingVertical: space.xs, paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.borderStrong, overflow: 'hidden' },
  partText: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, color: colors.text },
});
