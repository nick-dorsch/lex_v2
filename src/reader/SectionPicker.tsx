import { useEffect, useRef } from 'react';
import { Animated, BackHandler, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Section } from '@/db/store';
import { colors, fonts, radius, space, type } from '@/theme';

const ROW_HEIGHT = 52;

/** Chapter list over the reading area: touch a chapter to jump to its start. */
export function SectionPicker({
  sections,
  labels,
  current,
  onPick,
  onClose,
}: {
  sections: Section[];
  labels: string[];
  current: number;
  onPick: (sectionIdx: number) => void;
  onClose: () => void;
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
      <Pressable onPress={onClose} style={styles.header}>
        <Text style={type.label}>Chapters</Text>
      </Pressable>
      <FlatList
        data={sections}
        keyExtractor={(s) => String(s.idx)}
        getItemLayout={(_d, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index })}
        initialScrollIndex={Math.max(0, current - 3)}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => onPick(item.idx)}
            android_ripple={{ color: colors.buttonPressed }}
            style={[styles.row, item.idx === current && styles.rowCurrent]}>
            <Text style={[styles.label, item.idx === current && styles.labelCurrent]} numberOfLines={1}>
              {labels[item.idx]}
            </Text>
          </Pressable>
        )}
      />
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
  header: { padding: space.lg, paddingBottom: space.md },
  row: { height: ROW_HEIGHT, justifyContent: 'center', paddingHorizontal: space.lg },
  rowCurrent: { backgroundColor: colors.tokenLearning },
  label: { fontFamily: fonts.regular, fontSize: 16, color: colors.textMuted },
  labelCurrent: { fontFamily: fonts.bold, color: colors.text },
});
