import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { colors, fonts, radius, space, type } from '@/theme';

export function Button({
  label,
  onPress,
  variant = 'primary',
  busy = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  busy?: boolean;
  disabled?: boolean;
}) {
  const inactive = busy || disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      android_ripple={{ color: 'rgba(255,255,255,0.12)' }}
      style={[styles.button, styles[variant], inactive && styles.inactive]}>
      {busy && <ActivityIndicator size="small" color={variant === 'primary' ? colors.onGold : colors.text} />}
      <Text style={[styles.buttonLabel, variant === 'primary' && { color: colors.onGold }, variant === 'danger' && { color: colors.danger }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Field({ label, hint, ...input }: { label: string; hint?: string } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={type.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.textSubtle}
        selectionColor={colors.gold}
        autoCapitalize="none"
        autoCorrect={false}
        {...input}
        style={styles.input}
      />
      {hint && <Text style={styles.fieldHint}>{hint}</Text>}
    </View>
  );
}

export function Notice({ tone, children }: { tone: 'error' | 'info'; children: ReactNode }) {
  return (
    <View style={[styles.notice, tone === 'error' && styles.noticeError]}>
      <Text style={[type.muted, tone === 'error' && { color: colors.danger }]}>{children}</Text>
    </View>
  );
}

export function IconButton({ icon: Icon, label, onPress }: { icon: LucideIcon; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={label}
      hitSlop={10}
      android_ripple={{ color: 'rgba(255,255,255,0.12)', borderless: true, radius: 22 }}
      style={styles.icon}>
      <Icon size={22} color={colors.textMuted} strokeWidth={1.75} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.md + 2,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  primary: { backgroundColor: colors.gold },
  secondary: { backgroundColor: colors.button },
  danger: { borderWidth: 1, borderColor: colors.dangerBorder, backgroundColor: colors.dangerBg },
  inactive: { opacity: 0.55 },
  buttonLabel: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
  field: { gap: space.xs + 2 },
  input: {
    fontFamily: fonts.regular,
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md - 2,
  },
  fieldHint: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.textSubtle },
  notice: {
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'rgba(212, 162, 79, 0.34)',
    backgroundColor: 'rgba(212, 162, 79, 0.14)',
  },
  noticeError: { borderColor: colors.dangerBorder, backgroundColor: colors.dangerBg },
  icon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
