import type { SqlDriver, SqlValue } from '@/db/driver';
import { getSentences } from '@/db/store';
import { tokenize } from '@/text';

import type { ReviewState } from './schedule';

export interface ReviewCard {
  word: string;
  /** Occurrences in the imported books. */
  frequency: number;
  state: ReviewState;
}

export interface ReviewOptions {
  now: Date;
  /** Start of the current day, for the daily limit on new cards. */
  dayStart: Date;
  newPerDay: number;
}

/** No session is longer than this many due cards; the rest are there next time. */
const MAX_DUE = 200;
const PAGE = 1000;
const BATCH = 150;

/**
 * Counts the words of every book not yet counted. Runs after an import, and before revision
 * for books imported earlier.
 */
export async function indexBooks(db: SqlDriver): Promise<void> {
  const books = await db.all<{ id: number; language: string; sentenceCount: number }>(
    'SELECT id, language, sentence_count AS sentenceCount FROM books WHERE words_indexed = 0',
  );
  for (const book of books) {
    const words = new Map<string, { count: number; first: number }>();
    for (let from = 0; from < book.sentenceCount; from += PAGE) {
      for (const sentence of await getSentences(db, book.id, from, from + PAGE)) {
        for (const token of tokenize(sentence.text)) {
          if (!token.normalized) continue;
          const entry = words.get(token.normalized);
          if (entry) entry.count++;
          else words.set(token.normalized, { count: 1, first: sentence.idx });
        }
      }
    }
    const rows = [...words].map(([word, w]): SqlValue[] => [book.language, word, book.id, w.count, w.first]);
    await db.transaction(async () => {
      await db.run('DELETE FROM book_words WHERE book_id = ?', [book.id]);
      for (let i = 0; i < rows.length; i += BATCH) {
        const batch = rows.slice(i, i + BATCH);
        await db.run(
          `INSERT INTO book_words (language, word, book_id, count, first_sentence) VALUES ${batch.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
          batch.flat(),
        );
      }
      await db.run('UPDATE books SET words_indexed = 1 WHERE id = ?', [book.id]);
    });
  }
}

const CARD = `w.word, w.review_interval AS interval, w.review_ease AS ease, w.review_count AS count, w.review_lapses AS lapses,
  COALESCE((SELECT SUM(bw.count) FROM book_words bw WHERE bw.language = w.language AND bw.word = w.word), 0) AS frequency`;
/** The words met most often come first. */
const ORDER = 'frequency DESC, w.seen_count DESC, w.word';

type CardRow = ReviewState & { word: string; frequency: number };
const toCard = ({ word, frequency, ...state }: CardRow): ReviewCard => ({ word, frequency, state });

/** How many new cards may still be started today. */
async function newAllowance(db: SqlDriver, language: string, options: ReviewOptions): Promise<number> {
  const started = await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM words WHERE language = ? AND review_started_at >= ?', [
    language,
    options.dayStart.toISOString(),
  ]);
  return Math.max(0, options.newPerDay - (started?.n ?? 0));
}

/** The cards to revise now: those that are due, then today's share of words not yet revised. */
export async function getReviewQueue(db: SqlDriver, language: string, options: ReviewOptions): Promise<{ due: ReviewCard[]; fresh: ReviewCard[] }> {
  const due = await db.all<CardRow>(
    `SELECT ${CARD} FROM words w
     WHERE w.language = ? AND w.status = 'learning' AND w.review_due_at <= ? ORDER BY ${ORDER} LIMIT ?`,
    [language, options.now.toISOString(), MAX_DUE],
  );
  const fresh = await db.all<CardRow>(
    `SELECT ${CARD} FROM words w
     WHERE w.language = ? AND w.status = 'learning' AND w.review_due_at IS NULL ORDER BY ${ORDER} LIMIT ?`,
    [language, await newAllowance(db, language, options)],
  );
  return { due: due.map(toCard), fresh: fresh.map(toCard) };
}

export async function getReviewCounts(db: SqlDriver, language: string, options: ReviewOptions): Promise<{ due: number; fresh: number }> {
  const row = await db.get<{ due: number | null; fresh: number | null }>(
    `SELECT SUM(review_due_at <= ?) AS due, SUM(review_due_at IS NULL) AS fresh FROM words WHERE language = ? AND status = 'learning'`,
    [options.now.toISOString(), language],
  );
  return { due: row?.due ?? 0, fresh: Math.min(row?.fresh ?? 0, await newAllowance(db, language, options)) };
}

export async function recordReview(db: SqlDriver, language: string, word: string, next: ReviewState, dueAt: Date, now: Date): Promise<void> {
  await db.run(
    `UPDATE words SET review_due_at = ?, review_interval = ?, review_ease = ?, review_count = ?, review_lapses = ?,
       reviewed_at = ?, review_started_at = COALESCE(review_started_at, ?)
     WHERE language = ? AND word = ?`,
    [dueAt.toISOString(), next.interval, next.ease, next.count, next.lapses, now.toISOString(), now.toISOString(), language, word],
  );
}

/** A sentence the word occurs in, from the book opened most recently. */
export function getExample(db: SqlDriver, language: string, word: string): Promise<{ text: string; bookTitle: string } | null> {
  return db.get(
    `SELECT s.text, b.title AS bookTitle FROM book_words bw
     JOIN books b ON b.id = bw.book_id
     JOIN sentences s ON s.book_id = bw.book_id AND s.idx = bw.first_sentence
     WHERE bw.language = ? AND bw.word = ?
     ORDER BY COALESCE(b.opened_at, b.imported_at) DESC LIMIT 1`,
    [language, word],
  );
}

/** The last hint given for the word while reading, if any. */
export async function getLatestHint(db: SqlDriver, language: string, word: string): Promise<string | null> {
  const row = await db.get<{ text: string }>('SELECT text FROM hints WHERE language = ? AND word = ? ORDER BY created_at DESC LIMIT 1', [language, word]);
  return row?.text ?? null;
}

/** Every word being learned, the most frequent first. */
export async function getLearningWords(db: SqlDriver, language: string): Promise<string[]> {
  const rows = await db.all<{ word: string }>(`SELECT ${CARD} FROM words w WHERE w.language = ? AND w.status = 'learning' ORDER BY ${ORDER}`, [language]);
  return rows.map((r) => r.word);
}
