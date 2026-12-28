import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, fonts, space, type } from '@/theme';

export interface Bar {
  key: string;
  value: number;
  /** Under the bar. */
  tick: string;
  /** Beside the value while the bar is selected: "Today", "Mon 28 Dec". */
  label: string;
  /** False where nothing was counted, which is not the same as zero. */
  tracked: boolean;
}

const HEIGHT = 96;

/** Bars on a common baseline. One is selected, at first the last, and its value is written above; tap for another. */
export function BarChart({ title, bars }: { title: string; bars: Bar[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const selected = bars.find((b) => b.key === picked) ?? bars[bars.length - 1];
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <View style={styles.chart}>
      <View style={styles.caption}>
        <Text style={[type.muted, { flex: 1 }]}>{title}</Text>
        <Text style={type.muted}>
          {selected.label} <Text style={styles.value}>{selected.value}</Text>
        </Text>
      </View>
      <View style={styles.bars}>
        {bars.map((bar) => {
          const on = bar.key === selected.key;
          return (
            <Pressable
              key={bar.key}
              disabled={!bar.tracked}
              onPress={() => setPicked(bar.key)}
              accessibilityLabel={bar.tracked ? `${bar.label}: ${bar.value}` : `${bar.label}: not counted`}
              style={styles.column}>
              <View style={styles.plot}>
                {bar.value > 0 && (
                  <View style={[styles.bar, { height: Math.max(3, (bar.value / max) * HEIGHT) }, on && { backgroundColor: colors.gold }]} />
                )}
              </View>
              <Text numberOfLines={1} style={[styles.tick, on && { color: colors.text }, !bar.tracked && { opacity: 0.45 }]}>
                {bar.tick}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { gap: space.md },
  caption: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
  value: { fontFamily: fonts.bold, fontSize: 15, color: colors.text },
  bars: { flexDirection: 'row' },
  column: { flex: 1 },
  plot: {
    height: HEIGHT,
    alignItems: 'center',
    justifyContent: 'flex-end',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  bar: { width: '70%', maxWidth: 24, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: colors.buttonPressed },
  tick: { marginTop: space.xs, textAlign: 'center', fontFamily: fonts.regular, fontSize: 10, color: colors.textSubtle },
});
