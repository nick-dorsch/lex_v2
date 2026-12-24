import { Directory, File, Paths } from 'expo-file-system';

import { NATIVE_LANGUAGE } from '@/core/language';
import type { SqlDriver } from '@/db/driver';
import { openExpoDriver } from '@/db/drivers/expo';

import type { ConfiguredSource } from './sources';

const fileName = (language: string) => `${language}-${NATIVE_LANGUAGE.code}.db`;
const directory = () => new Directory(Paths.document, 'dictionaries');

/**
 * Dictionaries live in the user's book storage, next to the books:
 * <folder>/lex/dictionaries/es-en.db. The book listing only returns .epub files, so they stay out of the library.
 */
export const dictionaryKey = (language: string, prefix = '') =>
  `${prefix.replace(/^\/+|\/+$/g, '')}/lex/dictionaries/${fileName(language)}`.replace(/^\/+/, '');

const open = new Map<string, Promise<SqlDriver | null>>();

/** The installed dictionary for a language, or null if it has not been downloaded yet. */
export function getDictionary(language: string): Promise<SqlDriver | null> {
  let db = open.get(language);
  if (!db) {
    db = (async () => {
      const file = new File(directory(), fileName(language));
      // expo-sqlite wants a plain path for its directory argument, not a file:// URI.
      return file.exists ? openExpoDriver(file.name, directory().uri.replace(/^file:\/\//, '')) : null;
    })();
    open.set(language, db);
  }
  return db;
}

export function isDictionaryInstalled(language: string): boolean {
  return new File(directory(), fileName(language)).exists;
}

/** Downloads the dictionary from the book source, replacing any installed copy. Rejects if it is not there. */
export async function installDictionary(configured: ConfiguredSource, language: string): Promise<void> {
  const request = await configured.source.downloadUrl(dictionaryKey(language, configured.config.prefix));
  const dir = directory();
  if (!dir.exists) dir.create();
  const partial = new File(dir, `${fileName(language)}.part`);
  if (partial.exists) partial.delete();
  await File.downloadFileAsync(request.url, partial, { headers: request.headers });
  const target = new File(dir, fileName(language));
  if (target.exists) target.delete();
  partial.move(target);
  open.delete(language);
}
