import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { setAnthropicKey } from '@/services/secrets';
import { loadSource, saveS3Source } from '@/services/sources';
import { colors, space, type } from '@/theme';
import { Button, Notice } from '@/ui/controls';

/**
 * Opened by a lex://setup?endpoint=…&bucket=… link (see scripts/push-settings) so storage
 * details need not be typed on the phone. Nothing is saved until the user confirms, since
 * any app or web page can open such a link.
 */
export default function Setup() {
  const p = useLocalSearchParams<{
    endpoint?: string;
    bucket?: string;
    region?: string;
    prefix?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    anthropicKey?: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasStorage = Boolean(p.endpoint && p.bucket && p.accessKeyId && p.secretAccessKey);
  const close = () => router.replace('/');

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      if (hasStorage) {
        const existing = await loadSource().catch(() => null);
        await saveS3Source(
          {
            endpoint: p.endpoint!,
            bucket: p.bucket!,
            region: p.region || 'auto',
            prefix: p.prefix || undefined,
            accessKeyId: p.accessKeyId!,
            secretAccessKey: p.secretAccessKey!,
            pathStyle: true,
          },
          existing?.id,
        );
      }
      if (p.anthropicKey) await setAnthropicKey(p.anthropicKey);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not apply these settings.');
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.screen}>
      <Text style={type.title}>Apply settings?</Text>
      {hasStorage || p.anthropicKey ? (
        <>
          <Text style={type.muted}>These settings were sent to Lex from outside the app. Only continue if you sent them.</Text>
          {hasStorage && (
            <View style={styles.block}>
              <Text style={type.label}>Book storage</Text>
              <Text style={type.body}>{p.bucket}</Text>
              <Text style={type.muted}>{p.endpoint}</Text>
            </View>
          )}
          {p.anthropicKey && (
            <View style={styles.block}>
              <Text style={type.label}>Hints</Text>
              <Text style={type.body}>Anthropic API key</Text>
            </View>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          <View style={{ flex: 1 }} />
          <Button label="Apply" onPress={apply} busy={busy} />
          <Button label="Cancel" variant="secondary" onPress={close} disabled={busy} />
        </>
      ) : (
        <>
          <Text style={type.muted}>This link has no settings in it.</Text>
          <View style={{ flex: 1 }} />
          <Button label="Close" variant="secondary" onPress={close} />
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: space.lg, gap: space.lg },
  block: { gap: space.xs },
});
