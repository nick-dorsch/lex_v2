import { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { getAnthropicKey, setAnthropicKey } from '@/services/secrets';
import { loadSource, removeSource, saveS3Source } from '@/services/sources';
import { colors, type } from '@/theme';
import { Button, Field, Notice } from '@/ui/controls';
import { Divider, SettingsScreen } from '@/ui/SettingsScreen';

const EMPTY = { endpoint: '', region: 'auto', bucket: '', prefix: '', accessKeyId: '', secretAccessKey: '', pathStyle: true };

export default function Connection() {
  const [form, setForm] = useState(EMPTY);
  const [sourceId, setSourceId] = useState<number | undefined>();
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [keySaved, setKeySaved] = useState(false);
  useEffect(() => {
    (async () => {
      setApiKey((await getAnthropicKey()) ?? '');
      const existing = await loadSource().catch(() => null);
      if (existing) {
        setSourceId(existing.id);
        setForm({ ...EMPTY, ...existing.config, prefix: existing.config.prefix ?? '', secretAccessKey: existing.secretAccessKey });
      }
    })();
  }, []);

  const set = (key: keyof typeof EMPTY) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function saveSource() {
    setBusy(true);
    setMessage(null);
    try {
      await saveS3Source({ ...form, prefix: form.prefix || undefined }, sourceId);
      setSourceId((await loadSource())?.id);
      setMessage({ tone: 'info', text: 'Connected. Your books are in the library.' });
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof Error ? e.message : 'Could not connect.' });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (sourceId == null) return;
    await removeSource(sourceId);
    setSourceId(undefined);
    setForm(EMPTY);
    setMessage(null);
  }

  return (
    <SettingsScreen title="Connection">
      <Text style={type.heading}>Book storage</Text>
      <Text style={type.muted}>
        Any S3-compatible bucket (Cloudflare R2, AWS S3, Backblaze B2…) with books laid out as Author/Title/book.epub.
      </Text>
      <Field label="Endpoint" value={form.endpoint} onChangeText={set('endpoint')} placeholder="https://<account>.r2.cloudflarestorage.com" keyboardType="url" />
      <Field label="Bucket" value={form.bucket} onChangeText={set('bucket')} />
      <Field label="Region" value={form.region} onChangeText={set('region')} hint="Use “auto” for Cloudflare R2." />
      <Field label="Folder (optional)" value={form.prefix} onChangeText={set('prefix')} hint="Only if the Author folders are not at the top of the bucket." />
      <Field label="Access key ID" value={form.accessKeyId} onChangeText={set('accessKeyId')} />
      <Field label="Secret access key" value={form.secretAccessKey} onChangeText={set('secretAccessKey')} secureTextEntry />
      <View style={styles.switchRow}>
        <Text style={[type.body, { flex: 1 }]}>Path-style addressing</Text>
        <Switch
          value={form.pathStyle}
          onValueChange={(pathStyle) => setForm((f) => ({ ...f, pathStyle }))}
          trackColor={{ true: colors.gold, false: colors.border }}
          thumbColor={colors.text}
        />
      </View>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Button label={sourceId == null ? 'Connect' : 'Save and test'} onPress={saveSource} busy={busy} />
      {sourceId != null && <Button label="Disconnect" variant="danger" onPress={disconnect} />}

      <Divider />

      <Text style={type.heading}>Hints</Text>
      <Text style={type.muted}>
        In-context hints come from Claude Haiku using your own Anthropic API key. The key stays on this device.
      </Text>
      <Field
        label="Anthropic API key"
        value={apiKey}
        onChangeText={(v) => {
          setApiKey(v);
          setKeySaved(false);
        }}
        placeholder="sk-ant-…"
        secureTextEntry
      />
      <Button
        label={keySaved ? 'Saved' : 'Save key'}
        variant="secondary"
        onPress={async () => {
          await setAnthropicKey(apiKey);
          setKeySaved(true);
        }}
      />

    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  switchRow: { flexDirection: 'row', alignItems: 'center' },
});
