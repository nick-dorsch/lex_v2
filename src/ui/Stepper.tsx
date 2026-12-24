import { Minus, Plus, type LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, type } from '@/theme';

/** Steps a preference down and up through its choices. */
export function Stepper({
  preference,
  format,
}: {
  preference: { choices: number[]; use: () => number; set: (value: number) => Promise<void> };
  format: (value: number) => string;
}) {
  const value = preference.use();
  const at = preference.choices.indexOf(value);
  const step = (by: number) => {
    const next = preference.choices[at + by];
    if (next != null) preference.set(next);
  };
  return (
    <View style={styles.stepper}>
      <Step icon={Minus} label="Less" disabled={at <= 0} onPress={() => step(-1)} />
      <Text style={styles.value}>{format(value)}</Text>
      <Step icon={Plus} label="More" disabled={at >= preference.choices.length - 1} onPress={() => step(1)} />
    </View>
  );
}

function Step({ icon: Icon, label, disabled, onPress }: { icon: LucideIcon; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={label}
      android_ripple={{ color: colors.buttonPressed }}
      style={[styles.step, disabled && { opacity: 0.4 }]}>
      <Icon size={22} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  step: { flex: 1, alignItems: 'center', paddingVertical: space.md, borderRadius: radius.md, backgroundColor: colors.button, overflow: 'hidden' },
  value: { ...type.heading, width: 72, textAlign: 'center' },
});
