import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { WordStatus } from '@/db/store';
import { colors, fonts, radius, space, type } from '@/theme';

import type { WordRow } from './store';
import { useGloss, type Glosses } from './useWordList';

export const STATUS_LABEL: Record<WordStatus, string> = { learning: 'Learning', known: 'Known', seen: 'Seen' };
const STATUSES: WordStatus[] = ['learning', 'known', 'seen'];

/** A word in the list. Tapping it opens the choice of status. */
export const WordItem = memo(function WordItem({
  row,
  open,
  glosses,
  onToggle,
  onStatus,
}: {
  row: WordRow;
  open: boolean;
  glosses: Glosses;
  onToggle: (word: string) => void;
  onStatus: (word: string, status: WordStatus) => void;
}) {
  const gloss = useGloss(row.word, glosses);
  return (
    <View style={[styles.item, open && styles.itemOpen]}>
      <Pressable
        onPress={() => onToggle(row.word)}
        accessibilityState={{ expanded: open }}
        android_ripple={{ color: colors.button }}
        style={styles.row}>
        <View style={styles.text}>
          <Text style={styles.word}>{row.word}</Text>
          {/* Holds its line while empty, so that rows do not move as meanings arrive. */}
          <Text style={styles.gloss} numberOfLines={open ? 4 : 1}>
            {gloss ?? ' '}
          </Text>
        </View>
        <View style={styles.side}>
          <Text style={[styles.status, row.status === 'learning' && { color: colors.goldSoft }]}>{STATUS_LABEL[row.status]}</Text>
          <Text style={styles.note}>{[row.word.includes(' ') && 'expression', row.count != null && `×${row.count}`].filter(Boolean).join(' · ')}</Text>
        </View>
      </Pressable>
      {open && (
        <View style={styles.choices}>
          <View style={styles.buttons}>
            {STATUSES.map((status) => {
              const active = row.status === status;
              return (
                <Pressable
                  key={status}
                  onPress={() => !active && onStatus(row.word, status)}
                  accessibilityState={{ selected: active }}
                  android_ripple={{ color: colors.buttonPressed }}
                  style={[styles.button, active && styles.buttonActive]}>
                  <Text style={[styles.buttonLabel, active && { color: colors.onGold }]}>{STATUS_LABEL[status]}</Text>
                </Pressable>
              );
            })}
          </View>
          {row.status === 'seen' && <Text style={styles.explain}>Counts as known once you read past it without tapping it.</Text>}
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  item: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  itemOpen: { backgroundColor: colors.surfaceStrong },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
  text: { flex: 1 },
  word: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 26, color: colors.text },
  gloss: { ...type.muted },
  side: { alignItems: 'flex-end' },
  status: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 26, color: colors.textSubtle },
  note: { fontFamily: fonts.italic, fontSize: 12, lineHeight: 20, color: colors.textSubtle },
  choices: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.sm },
  buttons: { flexDirection: 'row', gap: space.sm },
  button: { flex: 1, alignItems: 'center', paddingVertical: space.md, borderRadius: radius.md, backgroundColor: colors.button, overflow: 'hidden' },
  buttonActive: { backgroundColor: colors.gold },
  buttonLabel: { fontFamily: fonts.medium, fontSize: 14, color: colors.text },
  explain: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.textSubtle },
});
