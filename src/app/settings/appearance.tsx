import { Minus, Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DEFAULT_FONT_SCALE, FONT_SCALES, setFontScale, useFontScale } from '@/services/preferences';
import { colors, radius, space, type } from '@/theme';
import { Button } from '@/ui/controls';
import { SettingsScreen } from '@/ui/SettingsScreen';

export default function Appearance() {
  const scale = useFontScale();
  const at = FONT_SCALES.indexOf(scale);
  const step = (by: number) => {
    const next = FONT_SCALES[at + by];
    if (next != null) setFontScale(next);
  };

  return (
    <SettingsScreen title="Appearance">
      <Text style={type.heading}>Reading text</Text>
      <Text style={type.muted}>How large the sentences are when you read.</Text>

      <View style={styles.stepper}>
        <Step icon={Minus} label="Smaller" disabled={at <= 0} onPress={() => step(-1)} />
        <Text style={styles.value}>{Math.round(scale * 100)}%</Text>
        <Step icon={Plus} label="Larger" disabled={at >= FONT_SCALES.length - 1} onPress={() => step(1)} />
      </View>

      <View style={styles.preview}>
        <Text style={[type.sentence, { fontSize: type.sentence.fontSize * scale, lineHeight: type.sentence.lineHeight * scale }]}>
          En un lugar de la Mancha, de cuyo nombre no quiero acordarme…
        </Text>
      </View>

      <Button
        label="Use the default size"
        variant="secondary"
        disabled={scale === DEFAULT_FONT_SCALE}
        onPress={() => setFontScale(DEFAULT_FONT_SCALE)}
      />
    </SettingsScreen>
  );
}

function Step({ icon: Icon, label, disabled, onPress }: { icon: typeof Minus; label: string; disabled: boolean; onPress: () => void }) {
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
  preview: { padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border },
});
