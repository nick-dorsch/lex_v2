import type { SqlDriver, SqlValue } from '@/db/driver';
import { getSetting, setSetting } from '@/db/store';

import {
  getPendingBooks,
  LooseReading,
  PENDING_BOOKS_KEY,
  rangesOf,
  sentencesOf,
  STATS_SINCE_KEY,
  WORD_COLUMN_NAMES,
  type BookProgress,
  type Snapshot,
  type WordRow,
} from './snapshot';

const later = (a: string | null, b: string | null) => (a == null || (b != null && b > a) ? b : a);
const earlier = (a: string | null, b: string | null) => (a == null || (b != null && b < a) ? b : a);

/** When the word was last given a status or revised; null for one that has only been seen. */
const changedAt = (w: WordRow) => later(later(w.learning_at, w.known_at), w.reviewed_at);

/**
 * One word from two histories. The side changed last decides the status and the revision
 * schedule, which belong together; the phone decides if neither is later. The rest is a
 * record of what has happened, and keeps the widest span. Counts take the higher rather than
 * the sum, because the two sides usually share most of their history.
 */
export function mergeWord(local: WordRow, backup: WordRow): WordRow {
  const winner = (changedAt(backup) ?? '') > (changedAt(local) ?? '') ? backup : local;
  return {
    ...winner,
    seen_count: Math.max(local.seen_count, backup.seen_count),
    first_seen_at: earlier(local.first_seen_at, backup.first_seen_at)!,
    last_seen_at: later(local.last_seen_at, backup.last_seen_at)!,
    learning_at: later(local.learning_at, backup.learning_at),
    known_at: later(local.known_at, backup.known_at),
    review_started_at: earlier(local.review_started_at, backup.review_started_at),
    reviewed_at: later(local.reviewed_at, backup.reviewed_at),
  };
}

interface LocalBook {
  id: number;
  key: string;
  language: string;
  position: number;
  sentenceCount: number;
  openedAt: string | null;
  importedAt: string;
}

/**
 * Where to be in a book held both here and in a backup: wherever it was read last. A copy
 * imported after the backup was made did not start from the backup's position, so there
 * having opened it since proves nothing, and the further of the two is taken.
 */
export function mergePosition(local: Omit<LocalBook, 'id' | 'key' | 'language'>, backup: BookProgress, backupMadeAt: string): number {
  if (backup.openedAt == null) return local.position;
  // A changed file has other sentences: go as far through it as before.
  const position =
    local.sentenceCount === backup.sentenceCount
      ? backup.position
      : Math.round((backup.position / Math.max(1, backup.sentenceCount - 1)) * (local.sentenceCount - 1));
  const restored = Math.max(0, Math.min(position, local.sentenceCount - 1));
  if (local.openedAt == null) return restored;
  if (local.importedAt > backupMadeAt) return Math.max(local.position, restored);
  return backup.openedAt > local.openedAt ? restored : local.position;
}

export interface MergeResult {
  wordsAdded: number;
  wordsUpdated: number;
  /** Books here whose position moved. */
  booksUpdated: number;
  /** Books that will continue where they were once they are imported. */
  booksPending: number;
}

/** Adds a snapshot to what is in the database, all of it or nothing. Doing it twice changes nothing more. */
export function mergeSnapshot(db: SqlDriver, snapshot: Snapshot): Promise<MergeResult> {
  return db.transaction(async () => {
    const words = await mergeWords(db, snapshot.words);
    const books = await mergeBooks(db, snapshot);

    const since = await getSetting(db, STATS_SINCE_KEY);
    const start = earlier(since, snapshot.statsSince);
    if (start != null && start !== since) await setSetting(db, STATS_SINCE_KEY, start);
    // A preference set on this phone stands.
    for (const [key, value] of Object.entries(snapshot.preferences)) {
      if ((await getSetting(db, key)) == null) await setSetting(db, key, value);
    }
    return { ...words, ...books };
  });
}

async function mergeWords(db: SqlDriver, words: WordRow[]) {
  const id = (w: WordRow) => `${w.language} ${w.word}`;
  const local = new Map((await db.all<WordRow>(`SELECT ${WORD_COLUMN_NAMES.join(', ')} FROM words`)).map((w) => [id(w), w]));
  const changed: WordRow[] = [];
  let wordsAdded = 0;
  for (const word of words) {
    const mine = local.get(id(word));
    const merged = mine ? mergeWord(mine, word) : word;
    if (!mine) wordsAdded++;
    else if (WORD_COLUMN_NAMES.every((c) => merged[c] === mine[c])) continue;
    changed.push(merged);
  }
  const updates = WORD_COLUMN_NAMES.filter((c) => c !== 'language' && c !== 'word').map((c) => `${c} = excluded.${c}`);
  await insertRows(
    db,
    `INSERT INTO words (${WORD_COLUMN_NAMES.join(', ')})`,
    changed.map((w) => WORD_COLUMN_NAMES.map((c) => w[c])),
    `ON CONFLICT (language, word) DO UPDATE SET ${updates.join(', ')}`,
  );
  return { wordsAdded, wordsUpdated: changed.length - wordsAdded };
}

async function mergeBooks(db: SqlDriver, snapshot: Snapshot) {
  const local = new Map((await localBooks(db)).map((b) => [b.key, b]));
  const pending = new Map((await getPendingBooks(db)).map((b) => [b.key, b]));
  const loose = await LooseReading.load(db);
  for (const book of pending.values()) loose.takeBook(book);

  // Reading that has no book here still counts for its day. It may already be here without
  // one, if the book was deleted since the backup, and must not be counted again.
  const unowned: SqlValue[][] = [];
  const keepLoose = (language: string, day: string, sentence: number) => {
    if (loose.take(language, day, sentence) == null) unowned.push([null, sentence, language, day]);
  };

  let booksUpdated = 0;
  for (const book of snapshot.books) {
    const mine = local.get(book.key);
    if (mine) {
      if (await applyProgress(db, mine, book, snapshot.createdAt, loose)) booksUpdated++;
      if (mine.sentenceCount !== book.sentenceCount) {
        for (const r of sentencesOf(book.read)) keepLoose(book.language, r.day, r.sentence);
      }
      continue;
    }
    const waiting = pending.get(book.key);
    if (waiting && waiting.sentenceCount !== book.sentenceCount) {
      // Two editions of the file: sentence numbers cannot be combined, so the first one restored stays.
      for (const r of sentencesOf(book.read)) keepLoose(book.language, r.day, r.sentence);
      continue;
    }
    const known = sentencesOf(waiting?.read ?? []);
    const counted = new Set(known.map((r) => r.sentence));
    const fresh = sentencesOf(book.read).filter((r) => !counted.has(r.sentence));
    for (const r of fresh) keepLoose(book.language, r.day, r.sentence);
    const newest = waiting && (waiting.openedAt ?? '') >= (book.openedAt ?? '') ? waiting : book;
    pending.set(book.key, { ...newest, read: rangesOf([...known, ...fresh]) });
  }
  for (const { language, ...range } of snapshot.readElsewhere) {
    for (const r of sentencesOf([range])) keepLoose(language, r.day, r.sentence);
  }
  await insertRows(db, 'INSERT INTO sentences_read (book_id, sentence, language, day)', unowned);
  await setSetting(db, PENDING_BOOKS_KEY, JSON.stringify([...pending.values()]));
  return { booksUpdated, booksPending: pending.size };
}

/** Gives a newly imported book the progress a restored backup had for it, if any. Call it once its words are indexed. */
export async function applyPendingProgress(db: SqlDriver, bookId: number): Promise<void> {
  const pending = await getPendingBooks(db);
  if (pending.length === 0) return;
  const book = (await localBooks(db)).find((b) => b.id === bookId);
  const progress = pending.find((p) => p.key === book?.key);
  if (!book || !progress) return;
  await db.transaction(async () => {
    const others = pending.filter((p) => p !== progress);
    const loose = await LooseReading.load(db);
    for (const other of others) loose.takeBook(other);
    await applyProgress(db, book, progress, book.importedAt, loose);
    await setSetting(db, PENDING_BOOKS_KEY, JSON.stringify(others));
  });
}

const localBooks = (db: SqlDriver) =>
  db.all<LocalBook>(
    `SELECT id, source_key AS key, language, position, sentence_count AS sentenceCount, opened_at AS openedAt, imported_at AS importedAt
     FROM books WHERE source_key IS NOT NULL ORDER BY COALESCE(opened_at, ''), id`,
  );

/** Whether the position moved. Reading already counted without the book is handed to it, not added. */
async function applyProgress(db: SqlDriver, mine: LocalBook, book: BookProgress, madeAt: string, loose: LooseReading): Promise<boolean> {
  const position = mergePosition(mine, book, madeAt);
  await db.run('UPDATE books SET position = ?, opened_at = ? WHERE id = ?', [position, later(mine.openedAt, book.openedAt), mine.id]);

  if (mine.sentenceCount === book.sentenceCount) {
    await insertRows(
      db,
      'INSERT OR IGNORE INTO book_words (language, word, book_id, count, first_sentence)',
      book.expressions.filter((e) => e.sentence < mine.sentenceCount).map((e) => [mine.language, e.word, mine.id, 1, e.sentence]),
    );
    const read = await db.all<{ sentence: number }>('SELECT sentence FROM sentences_read WHERE book_id = ?', [mine.id]);
    const counted = new Set(read.map((r) => r.sentence));
    for (const { day, sentence } of sentencesOf(book.read)) {
      if (counted.has(sentence)) continue;
      const id = loose.take(book.language, day, sentence);
      if (id != null) await db.run('DELETE FROM sentences_read WHERE rowid = ?', [id]);
    }
    // A sentence counts on the day it was first read.
    await insertRows(
      db,
      'INSERT INTO sentences_read (book_id, sentence, language, day)',
      sentencesOf(book.read).map((r) => [mine.id, r.sentence, book.language, r.day]),
      'ON CONFLICT (book_id, sentence) DO UPDATE SET day = min(day, excluded.day)',
    );
  }
  return position !== mine.position;
}

/** SQLite caps bound parameters per statement; stay far below the limit. */
async function insertRows(db: SqlDriver, insert: string, rows: SqlValue[][], suffix = ''): Promise<void> {
  if (rows.length === 0) return;
  const size = Math.floor(900 / rows[0].length);
  const tuple = `(${rows[0].map(() => '?').join(', ')})`;
  for (let i = 0; i < rows.length; i += size) {
    const batch = rows.slice(i, i + size);
    await db.run(`${insert} VALUES ${batch.map(() => tuple).join(', ')} ${suffix}`, batch.flat());
  }
}
