import { useState } from 'react';
import { Alert, Text } from 'react-native';

import type { BackupMode, FoundBackup } from '@/backup/run';
import { backUp, lookForBackup, restore, useBackupStatus } from '@/services/backup';
import { type } from '@/theme';
import { Button, Notice } from '@/ui/controls';
import { Divider, SettingsScreen } from '@/ui/SettingsScreen';

const pad = (n: number) => String(n).padStart(2, '0');
function when(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} at ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

export default function Backup() {
  const status = useBackupStatus();
  const [busy, setBusy] = useState<'backup' | 'restore' | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  async function attempt(kind: 'backup' | 'restore', task: () => Promise<string | null>) {
    setBusy(kind);
    setMessage(null);
    try {
      const text = await task();
      if (text) setMessage({ tone: 'info', text });
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof Error ? e.message : 'Something went wrong.' });
    } finally {
      setBusy(null);
    }
  }

  const save = (mode: BackupMode) =>
    attempt('backup', async () => {
      if ((await backUp(mode)) === 'saved') return 'Backed up.';
      Alert.alert(
        'There is already a backup',
        'It was made by another phone, or before Lex was reinstalled. Restore it first to keep what it holds, or replace it with what is on this phone.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Replace', style: 'destructive', onPress: () => save('replace') },
          { text: 'Restore', onPress: find },
        ],
      );
      return null;
    });

  const find = () =>
    attempt('restore', async () => {
      const found = await lookForBackup();
      if (!found) return 'There is no backup in your storage yet.';
      const { words, books, createdAt } = found.snapshot;
      const count = (s: string) => words.filter((w) => w.status === s).length;
      Alert.alert(
        'Restore this backup?',
        `${found.isPrevious ? 'The latest backup cannot be read. This is the one before it, made' : 'Made'} on ${when(createdAt)}, with ` +
          `${count('known')} known and ${count('learning')} learning words, and your place in ${plural(books.length, 'book')}.\n\n` +
          'It is added to what is on this phone. Where both have the same word or book, the more recent progress is kept.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Restore', onPress: () => apply(found) },
        ],
      );
      return null;
    });

  const apply = (found: FoundBackup) =>
    attempt('restore', async () => {
      const r = await restore(found);
      return (
        `Restored: ${plural(r.wordsAdded, 'word')} added and ${r.wordsUpdated} updated, ${plural(r.booksUpdated, 'book')} moved to where you were.` +
        (r.booksPending ? ` ${plural(r.booksPending, 'more book')} will open where you left off once added from the library.` : '')
      );
    });

  return (
    <SettingsScreen title="Backup">
      <Text style={type.heading}>Your progress</Text>
      <Text style={type.muted}>
        Your words, revision, reading history and place in each book are saved to your book storage when you leave the app, at
        most every half hour. Your keys are never included.
      </Text>
      {status && (
        <Text style={type.body}>
          {!status.connected
            ? 'Connect your book storage to have backups.'
            : status.backedUpAt
              ? `Last backup: ${when(status.backedUpAt)}`
              : 'Not backed up from this phone yet.'}
        </Text>
      )}
      {status?.foreign && (
        <Notice tone="error">
          Backups are paused. Your storage has a backup made by another phone, or before Lex was reinstalled. Restore it to
          carry on from it.
        </Notice>
      )}
      {status?.error && !message && (
        <Notice tone="error">
          {`The backup on ${when(status.error.at)} failed. ${status.error.message}`}
        </Notice>
      )}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Button label="Back up now" busy={busy === 'backup'} disabled={busy != null || !status?.connected} onPress={() => save('manual')} />

      <Divider />

      <Text style={type.heading}>Restore</Text>
      <Text style={type.muted}>
        Adds the backup in your storage to what is on this phone. Books are not in the backup: add them from the library again,
        and they open where you left off.
      </Text>
      <Button
        label="Restore from backup"
        variant="secondary"
        busy={busy === 'restore'}
        disabled={busy != null || !status?.connected}
        onPress={find}
      />
    </SettingsScreen>
  );
}
