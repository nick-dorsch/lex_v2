import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { LANGUAGES } from '@/core/language';
import { lookup } from '@/dictionary';
import { ankiFile, ankiNote } from '@/review/anki';
import { getExample, getLearningWords, indexBooks } from '@/review/store';

import { getDb } from './db';
import { getDictionary } from './dictionary';

/**
 * Writes every word being learned as an Anki note and hands the file to the share sheet.
 * Returns how many words were written; 0 if there are none.
 */
export async function exportToAnki(language: string, onProgress: (done: number, total: number) => void): Promise<number> {
  const db = await getDb();
  await indexBooks(db);
  const words = await getLearningWords(db, language);
  if (words.length === 0) return 0;
  const dictionary = await getDictionary(language).catch(() => null);
  const notes: string[] = [];
  for (const [i, word] of words.entries()) {
    const example = await getExample(db, language, word);
    const entry = dictionary ? await lookup(dictionary, word).catch(() => null) : null;
    notes.push(ankiNote({ word, example: example?.text ?? null, dictionary: entry }));
    if (i % 50 === 0) onProgress(i, words.length);
  }
  const name = LANGUAGES[language]?.name ?? language;
  const file = new File(Paths.cache, `lex-${language}-anki.txt`);
  if (file.exists) file.delete();
  file.write(ankiFile(`Lex ${name}`, notes));
  await Sharing.shareAsync(file.uri, { mimeType: 'text/plain', dialogTitle: 'Export to Anki' });
  return words.length;
}
