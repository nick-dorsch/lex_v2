import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text } from 'react-native';

import { colors, fonts, radius, space } from '@/theme';

import type { Gain } from './useReader';

/** Pops up after a swipe forward with what the sentence just read added to the vocabulary. */
export function GainBadge({ gain }: { gain: Gain | null }) {
  const life = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!gain || gain.known + gain.learning === 0) return;
    life.setValue(0);
    const run = Animated.sequence([
      Animated.spring(life, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 10 }),
      Animated.delay(900),
      Animated.timing(life, { toValue: 2, duration: 350, useNativeDriver: true }),
    ]);
    run.start();
    return () => run.stop();
  }, [gain, life]);

  if (!gain || gain.known + gain.learning === 0) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.badge,
        {
          opacity: life.interpolate({ inputRange: [0, 1, 2], outputRange: [0, 1, 0] }),
          transform: [
            { translateY: life.interpolate({ inputRange: [0, 1, 2], outputRange: [14, 0, -10] }) },
            { scale: life.interpolate({ inputRange: [0, 1, 2], outputRange: [0.85, 1, 1] }) },
          ],
        },
      ]}>
      {gain.known > 0 && <Text style={styles.known}>+{gain.known} known</Text>}
      {gain.learning > 0 && <Text style={styles.learning}>+{gain.learning} learning</Text>}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    top: space.md,
    alignSelf: 'center',
    flexDirection: 'row',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  known: { fontFamily: fonts.bold, fontSize: 14, color: colors.text },
  learning: { fontFamily: fonts.bold, fontSize: 14, color: colors.goldSoft },
});
