import { useEffect } from 'react';
import { BackHandler, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Book } from '@/db/store';
import { colors, fonts, radius, space, type } from '@/theme';

/** Book list over the words: touch a book to see only its words. */
export function BookPicker({
  books,
  current,
  onPick,
  onClose,
}: {
  books: Book[];
  current: number | null;
  onPick: (bookId: number | null) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  const choices = [{ id: null, title: 'All books', author: null }, ...books];
  return (
    <View style={styles.card}>
      <Pressable onPress={onClose} style={styles.header}>
        <Text style={type.label}>Words from</Text>
      </Pressable>
      <FlatList
        data={choices}
        keyExtractor={(b) => String(b.id)}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => onPick(item.id)}
            android_ripple={{ color: colors.buttonPressed }}
            style={[styles.row, item.id === current && styles.rowCurrent]}>
            <Text style={[styles.title, item.id === current && styles.titleCurrent]} numberOfLines={1}>
              {item.title}
            </Text>
            {item.author && (
              <Text style={styles.author} numberOfLines={1}>
                {item.author}
              </Text>
            )}
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    margin: space.md,
    backgroundColor: colors.bg,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    overflow: 'hidden',
  },
  header: { padding: space.lg, paddingBottom: space.md },
  row: { minHeight: 52, justifyContent: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm },
  rowCurrent: { backgroundColor: colors.tokenLearning },
  title: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, color: colors.textMuted },
  titleCurrent: { fontFamily: fonts.bold, color: colors.text },
  author: { fontFamily: fonts.italic, fontSize: 12, lineHeight: 18, color: colors.textSubtle },
});
