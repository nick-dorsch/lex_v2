import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, BackHandler, Pressable, ScrollView, StyleSheet } from 'react-native';

import { colors, radius, space } from '@/theme';

/**
 * A card covering the reading area. A touch anywhere on it or the back button dismisses it;
 * dragging still scrolls long contents. The footer, if any, stays pinned at the bottom.
 */
export function FullCard({ onClose, footer, children }: { onClose: () => void; footer?: ReactNode; children: ReactNode }) {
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
          {children}
        </Pressable>
      </ScrollView>
      {footer && (
        <Pressable onPress={onClose} style={styles.footer}>
          {footer}
        </Pressable>
      )}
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
  body: { flex: 1 },
  bodyContent: { flexGrow: 1 },
  touch: { flexGrow: 1, padding: space.lg },
  footer: { padding: space.md },
});
