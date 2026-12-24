import { useState } from 'react';
import { Text } from 'react-native';

import { LEARNING_LANGUAGE } from '@/core/language';
import { exportToAnki } from '@/services/ankiExport';
import { newPerDay } from '@/services/preferences';
import { type } from '@/theme';
import { Button, Notice } from '@/ui/controls';
import { Divider, SettingsScreen } from '@/ui/SettingsScreen';
import { Stepper } from '@/ui/Stepper';

export default function Revision() {
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  async function exportWords() {
    setMessage(null);
    setProgress('Preparing…');
    try {
      const count = await exportToAnki(LEARNING_LANGUAGE, (done, total) => setProgress(`${done} of ${total}`));
      if (count === 0) setMessage({ tone: 'info', text: 'There are no words being learned yet.' });
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof Error ? e.message : 'Could not export.' });
    } finally {
      setProgress(null);
    }
  }

  return (
    <SettingsScreen title="Revision">
      <Text style={type.heading}>New words each day</Text>
      <Text style={type.muted}>
        How many words you have not revised before are added each day, the ones you meet most often first. Words already in
        revision come back when they are due, whatever this is set to.
      </Text>
      <Stepper preference={newPerDay} format={String} />

      <Divider />

      <Text style={type.heading}>Anki</Text>
      <Text style={type.muted}>
        Saves the words you are learning as a file of notes, each with a sentence from your books and its dictionary entry. In
        Anki on a computer, choose File → Import and pick the file. Revision progress is not included.
      </Text>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Button label={progress ?? 'Export to Anki'} variant="secondary" busy={progress != null} onPress={exportWords} />
    </SettingsScreen>
  );
}
