import type { SqlDriver, SqlValue } from './driver';

export type WordStatus = 'seen' | 'learning' | 'known';

export interface Book {
  id: number;
  sourceId: number | null;
  sourceKey: string | null;
  title: string;
  author: string | null;
  language: string;
  coverPath: string | null;
  sentenceCount: number;
  position: number;
  importedAt: string;
  openedAt: string | null;
}

export interface Section {
  idx: number;
  title: string | null;
  firstSentence: number;
  sentenceCount: number;
}

export interface Sentence {
  idx: number;
  sectionIdx: number;
  paragraphStart: boolean;
  text: string;
}

export interface NewBook {
  sourceId: number | null;
  sourceKey: string | null;
  title: string;
  author: string | null;
  language: string;
  coverPath: string | null;
  sections: { title: string | null; sentences: { text: string; paragraphStart: boolean }[] }[];
}

export interface Source {
  id: number;
  kind: string;
  name: string;
  config: unknown;
}

export interface VocabCounts {
  seen: number;
  learning: number;
  known: number;
}

const BOOK_COLUMNS = `id, source_id AS sourceId, source_key AS sourceKey, title, author, language,
  cover_path AS coverPath, sentence_count AS sentenceCount, position,
  imported_at AS importedAt, opened_at AS openedAt`;

const now = () => new Date().toISOString();
const placeholders = (n: number) => Array(n).fill('?').join(', ');

/** SQLite caps bound parameters per statement; stay far below the limit. */
function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// --- Books ------------------------------------------------------------------

export async function insertBook(db: SqlDriver, book: NewBook): Promise<number> {
  return db.transaction(async () => {
    const total = book.sections.reduce((n, s) => n + s.sentences.length, 0);
    const { lastInsertRowId: bookId } = await db.run(
      `INSERT INTO books (source_id, source_key, title, author, language, cover_path, sentence_count, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [book.sourceId, book.sourceKey, book.title, book.author, book.language, book.coverPath, total, now()],
    );
    let idx = 0;
    const rows: SqlValue[][] = [];
    for (const [sectionIdx, section] of book.sections.entries()) {
      await db.run(
        'INSERT INTO sections (book_id, idx, title, first_sentence, sentence_count) VALUES (?, ?, ?, ?, ?)',
        [bookId, sectionIdx, section.title, idx, section.sentences.length],
      );
      for (const s of section.sentences) rows.push([bookId, idx++, sectionIdx, s.paragraphStart ? 1 : 0, s.text]);
    }
    for (const batch of chunks(rows, 100)) {
      await db.run(
        `INSERT INTO sentences (book_id, idx, section_idx, paragraph_start, text) VALUES ${batch.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
        batch.flat(),
      );
    }
    return bookId;
  });
}

export function listBooks(db: SqlDriver): Promise<Book[]> {
  return db.all<Book>(`SELECT ${BOOK_COLUMNS} FROM books ORDER BY COALESCE(opened_at, imported_at) DESC`);
}

export function getBook(db: SqlDriver, id: number): Promise<Book | null> {
  return db.get<Book>(`SELECT ${BOOK_COLUMNS} FROM books WHERE id = ?`, [id]);
}

export async function deleteBook(db: SqlDriver, id: number): Promise<void> {
  await db.run('DELETE FROM books WHERE id = ?', [id]);
}

export async function setPosition(db: SqlDriver, bookId: number, position: number): Promise<void> {
  await db.run('UPDATE books SET position = ?, opened_at = ? WHERE id = ?', [position, now(), bookId]);
}

export function getSections(db: SqlDriver, bookId: number): Promise<Section[]> {
  return db.all<Section>(
    `SELECT idx, title, first_sentence AS firstSentence, sentence_count AS sentenceCount
     FROM sections WHERE book_id = ? ORDER BY idx`,
    [bookId],
  );
}

/** Sentences with from <= idx < to. */
export async function getSentences(db: SqlDriver, bookId: number, from: number, to: number): Promise<Sentence[]> {
  const rows = await db.all<Omit<Sentence, 'paragraphStart'> & { paragraphStart: number }>(
    `SELECT idx, section_idx AS sectionIdx, paragraph_start AS paragraphStart, text
     FROM sentences WHERE book_id = ? AND idx >= ? AND idx < ? ORDER BY idx`,
    [bookId, from, to],
  );
  return rows.map((r) => ({ ...r, paragraphStart: r.paragraphStart === 1 }));
}

/** The first two sentences of every section, for naming chapters that have no heading. */
export async function getSectionOpenings(db: SqlDriver, bookId: number): Promise<Map<number, string[]>> {
  const rows = await db.all<{ sectionIdx: number; text: string }>(
    `SELECT s.section_idx AS sectionIdx, s.text
     FROM sentences s JOIN sections c ON c.book_id = s.book_id AND c.idx = s.section_idx
     WHERE s.book_id = ? AND s.idx < c.first_sentence + 2 ORDER BY s.idx`,
    [bookId],
  );
  const openings = new Map<number, string[]>();
  for (const r of rows) openings.set(r.sectionIdx, [...(openings.get(r.sectionIdx) ?? []), r.text]);
  return openings;
}

// --- Vocabulary -------------------------------------------------------------

export async function getWordStatuses(db: SqlDriver, language: string, words: string[]): Promise<Map<string, WordStatus>> {
  const out = new Map<string, WordStatus>();
  for (const batch of chunks([...new Set(words)], 200)) {
    const rows = await db.all<{ word: string; status: WordStatus }>(
      `SELECT word, status FROM words WHERE language = ? AND word IN (${placeholders(batch.length)})`,
      [language, ...batch],
    );
    for (const r of rows) out.set(r.word, r.status);
  }
  return out;
}

/** Records that the words of a newly shown sentence were encountered. New words start as 'seen'. */
export async function markSeen(db: SqlDriver, language: string, words: string[]): Promise<void> {
  const t = now();
  for (const batch of chunks([...new Set(words)], 100)) {
    await db.run(
      `INSERT INTO words (language, word, status, first_seen_at, last_seen_at)
       VALUES ${batch.map(() => "(?, ?, 'seen', ?, ?)").join(', ')}
       ON CONFLICT (language, word) DO UPDATE SET seen_count = seen_count + 1, last_seen_at = excluded.last_seen_at`,
      batch.flatMap((w) => [language, w, t, t]),
    );
  }
}

/** Reading past a sentence without asking for help means its still-'seen' words are known. */
export async function promoteSeenToKnown(db: SqlDriver, language: string, words: string[]): Promise<void> {
  const t = now();
  for (const batch of chunks([...new Set(words)], 200)) {
    await db.run(
      `UPDATE words SET status = 'known', known_at = ?
       WHERE language = ? AND status = 'seen' AND word IN (${placeholders(batch.length)})`,
      [t, language, ...batch],
    );
  }
}

export async function setWordStatus(db: SqlDriver, language: string, word: string, status: WordStatus): Promise<void> {
  const t = now();
  const stamp = status === 'learning' ? 'learning_at' : status === 'known' ? 'known_at' : null;
  await db.run(
    `INSERT INTO words (language, word, status, first_seen_at, last_seen_at${stamp ? `, ${stamp}` : ''})
     VALUES (?, ?, ?, ?, ?${stamp ? ', ?' : ''})
     ON CONFLICT (language, word) DO UPDATE SET status = excluded.status${stamp ? `, ${stamp} = excluded.${stamp}` : ''}${
       // A word that is known leaves revision; if it is forgotten later it starts again as a new card.
       status === 'known' ? ', review_due_at = NULL, review_interval = 0' : ''
     }`,
    stamp ? [language, word, status, t, t, t] : [language, word, status, t, t],
  );
}

/**
 * Records where an expression was met, as importing a book does for every word: revision
 * shows that sentence with it.
 */
export async function noteExpression(db: SqlDriver, language: string, key: string, bookId: number, sentence: number): Promise<void> {
  await db.run('INSERT OR IGNORE INTO book_words (language, word, book_id, count, first_sentence) VALUES (?, ?, ?, 1, ?)', [
    language,
    key,
    bookId,
    sentence,
  ]);
}

export async function getVocabCounts(db: SqlDriver, language: string): Promise<VocabCounts> {
  const rows = await db.all<{ status: WordStatus; n: number }>(
    'SELECT status, COUNT(*) AS n FROM words WHERE language = ? GROUP BY status',
    [language],
  );
  const counts: VocabCounts = { seen: 0, learning: 0, known: 0 };
  for (const r of rows) counts[r.status] = r.n;
  return counts;
}

// --- Hints cache ------------------------------------------------------------

export async function getCachedHint(db: SqlDriver, key: string): Promise<string | null> {
  return (await db.get<{ text: string }>('SELECT text FROM hints WHERE key = ?', [key]))?.text ?? null;
}

export async function putCachedHint(
  db: SqlDriver,
  hint: { key: string; language: string; word: string; model: string; text: string },
): Promise<void> {
  await db.run(
    'INSERT OR REPLACE INTO hints (key, language, word, model, text, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [hint.key, hint.language, hint.word, hint.model, hint.text, now()],
  );
}

// --- Sources & settings -----------------------------------------------------

export async function listSources(db: SqlDriver): Promise<Source[]> {
  const rows = await db.all<{ id: number; kind: string; name: string; config: string }>(
    'SELECT id, kind, name, config FROM sources ORDER BY id',
  );
  return rows.map((r) => ({ ...r, config: JSON.parse(r.config) }));
}

export async function saveSource(db: SqlDriver, source: Omit<Source, 'id'> & { id?: number }): Promise<number> {
  const config = JSON.stringify(source.config);
  if (source.id != null) {
    await db.run('UPDATE sources SET kind = ?, name = ?, config = ? WHERE id = ?', [source.kind, source.name, config, source.id]);
    return source.id;
  }
  const r = await db.run('INSERT INTO sources (kind, name, config, created_at) VALUES (?, ?, ?, ?)', [
    source.kind,
    source.name,
    config,
    now(),
  ]);
  return r.lastInsertRowId;
}

export async function deleteSource(db: SqlDriver, id: number): Promise<void> {
  await db.run('DELETE FROM sources WHERE id = ?', [id]);
}

export async function getSetting(db: SqlDriver, key: string): Promise<string | null> {
  return (await db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]))?.value ?? null;
}

export async function setSetting(db: SqlDriver, key: string, value: string): Promise<void> {
  await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value]);
}
