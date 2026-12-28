import { Directory, File, Paths } from 'expo-file-system';

import { NATIVE_LANGUAGE } from '@/core/language';
import type { SqlDriver } from '@/db/driver';
import { createPhraseFinder, dictionaryMeta, SCHEMA_VERSION, type PhraseFinder } from '@/dictionary';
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
    // A dictionary that is missing or would not open is looked for again next time.
    const forget = () => open.get(language) === db && open.delete(language);
    db.then((opened) => opened ?? forget(), forget);
  }
  return db;
}

const finders = new Map<string, Promise<PhraseFinder | null>>();

/** Finds the installed dictionary's expressions in text, or null if there is no dictionary. */
export function getPhraseFinder(language: string): Promise<PhraseFinder | null> {
  let finder = finders.get(language);
  if (!finder) {
    finder = getDictionary(language).then(
      (db) => db && createPhraseFinder(db),
      () => null,
    );
    finders.set(language, finder);
    const made = finder;
    made.then((f) => f ?? (finders.get(language) === made && finders.delete(language)));
  }
  return finder;
}

export function isDictionaryInstalled(language: string): boolean {
  return new File(directory(), fileName(language)).exists;
}

/** Whether the installed dictionary was built before something the app now reads from it, such as expressions. */
export async function isDictionaryOutdated(language: string): Promise<boolean> {
  const db = await getDictionary(language).catch(() => null);
  if (!db) return false;
  const meta = await dictionaryMeta(db).catch(() => null);
  return meta != null && meta.schemaVersion < SCHEMA_VERSION;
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
  // The installed copy may be open: it is closed before its file goes.
  const installed = await open.get(language)?.catch(() => null);
  open.delete(language);
  finders.delete(language);
  await installed?.close().catch(() => {});
  if (target.exists) target.delete();
  partial.move(target);
  open.delete(language);
  finders.delete(language);
}
