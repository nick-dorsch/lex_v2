import { StyleSheet, Text, View } from 'react-native';

import { splitTranslation } from '@/hints';
import { colors, fonts, space, type } from '@/theme';

import { FullCard } from './FullCard';
import { ReplyStatus } from './HintBody';
import type { SentenceState } from './useReader';

/** Covers the reading area with a sentence, its translation, and what makes it hard if anything does. */
export function SentenceCard({ sentence, onClose }: { sentence: SentenceState; onClose: () => void }) {
  const { translation, note } = splitTranslation(sentence.text);
  return (
    <FullCard onClose={onClose}>
      <Text style={styles.sentence}>{sentence.original}</Text>
      <View style={styles.divider} />
      {translation ? <Text style={styles.translation}>{translation}</Text> : null}
      {note ? <Text style={styles.note}>{note}</Text> : null}
      <ReplyStatus reply={sentence} />
    </FullCard>
  );
}

const styles = StyleSheet.create({
  sentence: { fontFamily: fonts.medium, fontSize: 20, lineHeight: 33, color: colors.goldSoft },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.borderStrong, marginVertical: space.lg },
  translation: { ...type.body, fontSize: 18, lineHeight: 30 },
  note: { ...type.body, marginTop: space.lg, lineHeight: 25, color: colors.textMuted },
});
