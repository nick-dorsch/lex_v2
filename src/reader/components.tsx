import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { WordStatus } from '@/db/store';
import type { Token } from '@/text';
import { colors, fonts, radius, space, type } from '@/theme';

export function ProgressLine({ fraction }: { fraction: number }) {
  return (
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, { width: `${Math.min(100, Math.max(0, fraction * 100))}%` }]} />
    </View>
  );
}

/** The sentence being read: every word is a tappable pill coloured by its learning status. */
export function SentenceTokens({
  tokens,
  statuses,
  selected,
  onSelect,
  scale = 1,
  indexOffset = 0,
  heading = false,
}: {
  tokens: Token[];
  statuses: Map<string, WordStatus>;
  selected: number | null;
  onSelect: (index: number) => void;
  /** Shrinks very long sentences so they fit the screen. */
  scale?: number;
  /** Added to a token's index here to give the index reported and compared with `selected`. */
  indexOffset?: number;
  /** A chapter heading: set in the bold face. */
  heading?: boolean;
}) {
  const sized = scale === 1 ? type.sentence : { ...type.sentence, fontSize: type.sentence.fontSize * scale, lineHeight: type.sentence.lineHeight * scale };
  const text = heading ? { ...sized, fontFamily: fonts.bold } : sized;
  // Tokens with no space between them (a word and its comma, "—¡Un") wrap as one unit, so a
  // line never starts with stray punctuation.
  const clusters: number[][] = [];
  tokens.forEach((token, i) => {
    if (i > 0 && token.start === tokens[i - 1].end) clusters[clusters.length - 1].push(i);
    else clusters.push([i]);
  });
  return (
    <View style={styles.tokens}>
      {clusters.map((cluster) => (
        <View key={cluster[0]} style={styles.cluster}>
          {cluster.map((i) => {
            const token = tokens[i];
            if (!token.isWord) {
              return (
                <Text key={i} style={[text, styles.punctuation]}>
                  {token.text}
                </Text>
              );
            }
            const status = token.normalized ? statuses.get(token.normalized) : undefined;
            return (
              <Pressable
                key={i}
                onPress={() => onSelect(i + indexOffset)}
                hitSlop={{ top: 6, bottom: 6 }}
                style={[
                  styles.word,
                  status === 'seen' && styles.wordSeen,
                  status === 'learning' && styles.wordLearning,
                  selected === i + indexOffset && styles.wordSelected,
                ]}>
                <Text style={text}>{token.text}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function StatusButtons({
  status,
  onLearning,
  onKnown,
}: {
  status: WordStatus | undefined;
  onLearning: () => void;
  onKnown: () => void;
}) {
  return (
    <View style={styles.buttons}>
      <StatusButton label="Learning" active={status === 'learning'} onPress={onLearning} />
      <StatusButton label="Known" active={status === 'known'} onPress={onKnown} />
    </View>
  );
}

function StatusButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: colors.buttonPressed }}
      style={[styles.button, active && styles.buttonActive]}>
      <Text style={[styles.buttonLabel, active && styles.buttonLabelActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  progressTrack: { height: StyleSheet.hairlineWidth * 2, backgroundColor: colors.progressTrack },
  progressFill: { height: '100%', backgroundColor: colors.text },
  tokens: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: space.xs, columnGap: 5 },
  cluster: { flexDirection: 'row', alignItems: 'center', maxWidth: '100%' },
  punctuation: { opacity: 0.78 },
  word: {
    paddingHorizontal: 3,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  wordSeen: { backgroundColor: colors.tokenSeen, borderColor: colors.tokenSeenBorder },
  wordLearning: { backgroundColor: colors.tokenLearning },
  wordSelected: { backgroundColor: colors.tokenFocused, borderColor: colors.tokenFocusedBorder, borderWidth: 2, paddingHorizontal: 2 },
  buttons: { flexDirection: 'row', gap: space.md },
  button: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: space.md + 2,
    borderRadius: radius.md,
    backgroundColor: colors.button,
    overflow: 'hidden',
  },
  buttonActive: { backgroundColor: colors.gold },
  buttonLabel: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
  buttonLabelActive: { color: colors.onGold },
});
