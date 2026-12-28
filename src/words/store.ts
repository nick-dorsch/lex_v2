import type { SqlDriver, SqlValue } from '@/db/driver';
import { setWordStatus, type VocabCounts, type WordStatus } from '@/db/store';
import { normalizeWord } from '@/text/tokenize';

export type WordSort = 'alphabetical' | 'recent' | 'frequency';

export interface WordFilter {
  /** Part of a word, as typed. */
  search: string;
  status: WordStatus | 'all';
  /** Only words that occur in this book. */
  bookId: number | null;
  /** Only expressions: entries of more than one word. */
  expressions: boolean;
  /** 'frequency' is within the chosen book; without one it falls back to 'alphabetical'. */
  sort: WordSort;
}

export interface WordRow {
  word: string;
  status: WordStatus;
  /** Occurrences in the chosen book; null if no book is chosen. */
  count: number | null;
}

/** Where a page ended. Pages follow on from a row, not an offset, so changing a word's status never makes one skip. */
export interface WordCursor {
  starts: number;
  sortKey: string | number;
  word: string;
}

export interface WordPage {
  rows: WordRow[];
  /** Null at the end of the list. */
  next: WordCursor | null;
}

export const PAGE_SIZE = 60;

/** Accented letters that typing the plain letter also finds. SQLite itself knows only ASCII. */
const ACCENTED: Record<string, string> = { a: 'áàâä', e: 'éèêë', i: 'íìîï', o: 'óòôö', u: 'úùûü', n: 'ñ', c: 'ç' };

/** Sorts "árbol" with the a's, and ñ after n, for the accents Spanish uses. */
const ALPHABETICAL = [...'áa,ée,íi,óo,úu,üu'.split(','), 'ñn~'].reduce((sql, [from, ...to]) => `replace(${sql}, '${from}', '${to.join('')}')`, 'w.word');

/** When the word was last given a status; one that is only 'seen' has been so since it was first met. */
const CHANGED = "max(w.first_seen_at, COALESCE(w.learning_at, ''), COALESCE(w.known_at, ''))";

/** A GLOB pattern for the text itself. An accent that is typed has to be there; one left out may be. */
export function globFor(search: string): string {
  const text = normalizeWord(search.trim().replace(/\s+/g, ' '));
  return Array.from(text, (c) => (ACCENTED[c] ? `[${c}${ACCENTED[c]}]` : '*?['.includes(c) ? `[${c}]` : c)).join('');
}

/** FROM and WHERE for everything but the status. */
function matching(language: string, filter: WordFilter): { sql: string; params: SqlValue[] } {
  const params: SqlValue[] = [];
  let sql = 'FROM words w';
  if (filter.bookId != null) {
    // CROSS JOIN makes SQLite start from the book's words, which are far fewer than all words.
    sql = 'FROM book_words b CROSS JOIN words w ON w.language = b.language AND w.word = b.word';
  }
  sql += ' WHERE w.language = ?';
  params.push(language);
  if (filter.bookId != null) {
    sql += ' AND b.book_id = ?';
    params.push(filter.bookId);
  }
  if (filter.expressions) sql += " AND instr(w.word, ' ') > 0";
  const glob = globFor(filter.search);
  if (glob) {
    sql += ' AND w.word GLOB ?';
    params.push(`*${glob}*`);
  }
  return { sql, params };
}

/** One page of the list. When searching, words that start with the text come before those that contain it. */
export async function listWords(
  db: SqlDriver,
  language: string,
  filter: WordFilter,
  after: WordCursor | null = null,
  limit = PAGE_SIZE,
): Promise<WordPage> {
  const byFrequency = filter.sort === 'frequency' && filter.bookId != null;
  const sortKey = byFrequency ? 'b.count' : filter.sort === 'recent' ? CHANGED : ALPHABETICAL;
  const descending = byFrequency || filter.sort === 'recent';
  const glob = globFor(filter.search);
  const from = matching(language, filter);

  const params: SqlValue[] = [];
  if (glob) params.push(`${glob}*`);
  params.push(...from.params);
  if (filter.status !== 'all') params.push(filter.status);
  if (after) params.push(after.starts, after.starts, after.sortKey, after.sortKey, after.word);
  params.push(limit + 1);

  const rows = await db.all<WordRow & WordCursor>(
    `SELECT * FROM (
       SELECT w.word, w.status, ${filter.bookId != null ? 'b.count' : 'NULL'} AS count,
         ${glob ? 'w.word GLOB ?' : '1'} AS starts, ${sortKey} AS sortKey
       ${from.sql}${filter.status !== 'all' ? ' AND w.status = ?' : ''}
     )
     ${after ? `WHERE starts < ? OR (starts = ? AND (sortKey ${descending ? '<' : '>'} ? OR (sortKey = ? AND word > ?)))` : ''}
     ORDER BY starts DESC, sortKey ${descending ? 'DESC' : 'ASC'}, word LIMIT ?`,
    params,
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    rows: page.map(({ word, status, count }) => ({ word, status, count })),
    next: rows.length > limit ? { starts: last.starts, sortKey: last.sortKey, word: last.word } : null,
  };
}

/** How many words of each status match the rest of the filter. */
export async function countWords(db: SqlDriver, language: string, filter: WordFilter): Promise<VocabCounts> {
  const { sql, params } = matching(language, filter);
  const rows = await db.all<{ status: WordStatus; n: number }>(`SELECT w.status, COUNT(*) AS n ${sql} GROUP BY w.status`, params);
  const counts: VocabCounts = { seen: 0, learning: 0, known: 0 };
  for (const r of rows) counts[r.status] = r.n;
  return counts;
}

/**
 * Corrects a word's status by hand, as the reader does. A word put back to 'seen' also leaves
 * revision, as a known one does: otherwise its old schedule would return with it if it is
 * learned again, even after reading on has made it known in between.
 */
export async function changeStatus(db: SqlDriver, language: string, word: string, status: WordStatus): Promise<void> {
  await setWordStatus(db, language, word, status);
  if (status === 'seen') {
    await db.run('UPDATE words SET review_due_at = NULL, review_interval = 0 WHERE language = ? AND word = ?', [language, word]);
  }
}
