import { StyleSheet, Text, View } from 'react-native';

import { fontScale } from '@/services/preferences';
import { colors, radius, space, type } from '@/theme';
import { Button } from '@/ui/controls';
import { SettingsScreen } from '@/ui/SettingsScreen';
import { Stepper } from '@/ui/Stepper';

export default function Appearance() {
  const scale = fontScale.use();

  return (
    <SettingsScreen title="Appearance">
      <Text style={type.heading}>Reading text</Text>
      <Text style={type.muted}>How large the sentences are when you read.</Text>

      <Stepper preference={fontScale} format={(v) => `${Math.round(v * 100)}%`} />

      <View style={styles.preview}>
        <Text style={[type.sentence, { fontSize: type.sentence.fontSize * scale, lineHeight: type.sentence.lineHeight * scale }]}>
          En un lugar de la Mancha, de cuyo nombre no quiero acordarme…
        </Text>
      </View>

      <Button
        label="Use the default size"
        variant="secondary"
        disabled={scale === fontScale.fallback}
        onPress={() => fontScale.set(fontScale.fallback)}
      />
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  preview: { padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border },
});
