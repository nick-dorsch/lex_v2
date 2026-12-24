import { useEffect, useRef } from 'react';
import { Animated, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { WordStatus } from '@/db/store';
import { colors, fonts, radius, space } from '@/theme';

import { StatusButtons } from './components';
import { HintBody } from './HintBody';
import type { HintState } from './useReader';

/**
 * Covers the reading area while a word is selected: the word, its dictionary entry and hint,
 * with the Learning / Known choice pinned at the bottom. A touch anywhere on it, the back button,
 * or choosing a status dismisses it; dragging still scrolls a long entry.
 */
export function WordCard({
  word,
  hint,
  status,
  onClose,
  onMark,
}: {
  word: string;
  hint: HintState;
  status: WordStatus | undefined;
  onClose: () => void;
  onMark: (status: WordStatus) => void;
}) {
  const shown = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(shown, { toValue: 1, duration: 160, useNativeDriver: true }).start();
  }, [shown]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  return (
    <Animated.View
      style={[
        styles.card,
        { opacity: shown, transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] },
      ]}>
      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
        <Pressable onPress={onClose} accessibilityLabel="Close" style={styles.touch}>
          <Text style={styles.word}>{word}</Text>
          <HintBody hint={hint} />
        </Pressable>
      </ScrollView>
      <Pressable onPress={onClose} style={styles.footer}>
        <StatusButtons status={status} onLearning={() => onMark('learning')} onKnown={() => onMark('known')} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    ...StyleSheet.absoluteFill,
    margin: space.md,
    backgroundColor: colors.bg,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    elevation: 8,
    overflow: 'hidden',
  },
  word: { marginBottom: space.sm, fontFamily: fonts.bold, fontSize: 28, lineHeight: 40, color: colors.goldSoft },
  body: { flex: 1 },
  bodyContent: { flexGrow: 1 },
  touch: { flexGrow: 1, padding: space.lg },
  footer: { padding: space.md },
});
