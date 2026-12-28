import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';

import type { SqlDriver, SqlValue } from '@/db/driver';
import { getSetting, type WordStatus } from '@/db/store';

/** Raise this only when an app that knows the old number could no longer read the file correctly. */
export const SNAPSHOT_VERSION = 1;
const FORMAT = 'lex-backup';

/** Setting that holds the progress of restored books until they are imported on this phone. */
export const PENDING_BOOKS_KEY = 'backup.pendingBooks';
/** Setting that says when reading began to be counted (see src/stats). */
export const STATS_SINCE_KEY = 'stats_since';
/** Preferences that belong to the reader rather than the phone. No other setting is copied. */
const PREFERENCES = ['review.newPerDay', 'reader.fontScale'];

export interface WordRow {
  language: string;
  word: string;
  status: WordStatus;
  seen_count: number;
  first_seen_at: string;
  last_seen_at: string;
  learning_at: string | null;
  known_at: string | null;
  review_due_at: string | null;
  review_interval: number;
  review_ease: number;
  review_count: number;
  review_lapses: number;
  review_started_at: string | null;
  reviewed_at: string | null;
}

/** Each column's type (text? may be null), and its value if a file lacks it (undefined: the file has to have it). */
const WORD_COLUMNS: { [K in keyof WordRow]: { type: 'text' | 'text?' | 'number'; missing?: WordRow[K] } } = {
  language: { type: 'text' },
  word: { type: 'text' },
  status: { type: 'text' },
  seen_count: { type: 'number', missing: 1 },
  first_seen_at: { type: 'text' },
  last_seen_at: { type: 'text' },
  learning_at: { type: 'text?', missing: null },
  known_at: { type: 'text?', missing: null },
  review_due_at: { type: 'text?', missing: null },
  review_interval: { type: 'number', missing: 0 },
  review_ease: { type: 'number', missing: 2.5 },
  review_count: { type: 'number', missing: 0 },
  review_lapses: { type: 'number', missing: 0 },
  review_started_at: { type: 'text?', missing: null },
  reviewed_at: { type: 'text?', missing: null },
};
export const WORD_COLUMN_NAMES = Object.keys(WORD_COLUMNS) as (keyof WordRow)[];

/** An expression met in a book, and the sentence revision shows with it. */
export interface Expression {
  word: string;
  sentence: number;
}

/** The sentences from <= idx < to, first read on this day. */
export interface ReadRange {
  day: string;
  from: number;
  to: number;
}

export interface BookProgress {
  /** The book's key in the source: local ids do not survive a reinstall. */
  key: string;
  title: string;
  language: string;
  position: number;
  /** Sentence numbers only mean the same thing in a copy that was split into this many. */
  sentenceCount: number;
  openedAt: string | null;
  expressions: Expression[];
  read: ReadRange[];
}

export interface Snapshot {
  createdAt: string;
  /** The installation that wrote it. */
  installId: string;
  words: WordRow[];
  books: BookProgress[];
  /** Reading in books since deleted, which still counts in the statistics. Ranges may repeat. */
  readElsewhere: (ReadRange & { language: string })[];
  statsSince: string | null;
  preferences: Record<string, string>;
}

/** `message` is written to be shown to the user. */
export class BackupError extends Error {
  constructor(
    readonly code: 'damaged' | 'newer',
    message: string,
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

export async function getPendingBooks(db: SqlDriver): Promise<BookProgress[]> {
  const saved = await getSetting(db, PENDING_BOOKS_KEY);
  return saved ? JSON.parse(saved) : [];
}

/**
 * The rows of `sentences_read` that belong to no book here. Those of a restored book that is
 * not imported yet are among them, so that they count already; `getPendingBooks` says which.
 */
export class LooseReading {
  private readonly rows = new Map<string, number[]>();

  static async load(db: SqlDriver): Promise<LooseReading> {
    const loose = new LooseReading();
    for (const r of await db.all<{ id: number; language: string; day: string; sentence: number }>(
      'SELECT rowid AS id, language, day, sentence FROM sentences_read WHERE book_id IS NULL ORDER BY language, day, sentence',
    )) {
      const key = `${r.language} ${r.day} ${r.sentence}`;
      const ids = loose.rows.get(key);
      if (ids) ids.push(r.id);
      else loose.rows.set(key, [r.id]);
    }
    return loose;
  }

  /** Claims a row for this sentence, if there is one nobody has claimed. */
  take(language: string, day: string, sentence: number): number | null {
    return this.rows.get(`${language} ${day} ${sentence}`)?.pop() ?? null;
  }

  takeBook(book: BookProgress): number[] {
    const ids: number[] = [];
    for (const { day, sentence } of sentencesOf(book.read)) {
      const id = this.take(book.language, day, sentence);
      if (id != null) ids.push(id);
    }
    return ids;
  }

  /** What is left unclaimed. */
  rest(): { language: string; day: string; sentence: number }[] {
    return [...this.rows].flatMap(([key, ids]) => {
      const [language, day, sentence] = key.split(' ');
      return ids.map(() => ({ language, day, sentence: Number(sentence) }));
    });
  }
}

export const sentencesOf = (ranges: ReadRange[]): { day: string; sentence: number }[] =>
  ranges.flatMap(({ day, from, to }) => Array.from({ length: to - from }, (_, i) => ({ day, sentence: from + i })));

export function rangesOf(sentences: { day: string; sentence: number }[]): ReadRange[] {
  const ranges: ReadRange[] = [];
  const sorted = [...sentences].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.sentence - b.sentence));
  for (const { day, sentence } of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last.day === day && last.to === sentence) last.to++;
    else ranges.push({ day, from: sentence, to: sentence + 1 });
  }
  return ranges;
}

function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

/** Everything worth keeping that is in the database. */
export async function readSnapshot(db: SqlDriver, installId: string, now: Date): Promise<Snapshot> {
  const words = await db.all<WordRow>(`SELECT ${WORD_COLUMN_NAMES.join(', ')} FROM words ORDER BY language, word`);

  // Importing a book counts its words afresh, but expressions are only noted as they are met:
  // they are the one part of book_words that could not be made again.
  const expressions = groupBy(
    await db.all<Expression & { bookId: number }>(
      `SELECT book_id AS bookId, word, first_sentence AS sentence FROM book_words WHERE instr(word, ' ') > 0 ORDER BY book_id, word`,
    ),
    (e) => e.bookId,
  );
  const read = groupBy(
    await db.all<{ bookId: number; day: string; sentence: number }>(
      'SELECT book_id AS bookId, day, sentence FROM sentences_read WHERE book_id IS NOT NULL',
    ),
    (r) => r.bookId,
  );

  // Books restored but not imported yet are still progress, and go into the next backup too.
  const pending = await getPendingBooks(db);
  const books = new Map(pending.map((b) => [b.key, b]));
  const loose = await LooseReading.load(db);
  for (const book of pending) loose.takeBook(book);
  for (const { id, ...book } of await db.all<Omit<BookProgress, 'expressions' | 'read'> & { id: number }>(
    `SELECT id, source_key AS key, title, language, position, sentence_count AS sentenceCount, opened_at AS openedAt
     FROM books WHERE source_key IS NOT NULL ORDER BY COALESCE(opened_at, ''), id`,
  )) {
    books.set(book.key, {
      ...book,
      expressions: (expressions.get(id) ?? []).map(({ word, sentence }) => ({ word, sentence })),
      read: rangesOf(read.get(id) ?? []),
    });
  }

  const preferences: Record<string, string> = {};
  for (const key of PREFERENCES) {
    const value = await getSetting(db, key);
    if (value != null) preferences[key] = value;
  }
  return {
    createdAt: now.toISOString(),
    installId,
    words,
    books: [...books.values()],
    readElsewhere: [...groupBy(loose.rest(), (r) => r.language)].flatMap(([language, rows]) =>
      rangesOf(rows).map((range) => ({ language, ...range })),
    ),
    statsSince: await getSetting(db, STATS_SINCE_KEY),
    preferences,
  };
}

/** Changes whenever progress is made, and is far cheaper than a snapshot. Null if there is no progress at all. */
export async function fingerprint(db: SqlDriver): Promise<string | null> {
  const words = await db.get<Record<string, SqlValue>>(
    `SELECT COUNT(*) AS n, SUM(status = 'learning') AS learning, SUM(status = 'known') AS known, SUM(seen_count) AS seen,
       MAX(last_seen_at) AS seenAt, MAX(learning_at) AS learningAt, MAX(known_at) AS knownAt,
       SUM(review_count) AS reviews, MAX(reviewed_at) AS reviewedAt FROM words`,
  );
  const books = await db.get<Record<string, SqlValue>>('SELECT COUNT(*) AS n, SUM(position) AS at, MAX(opened_at) AS openedAt FROM books');
  const read = await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sentences_read');
  if (!words?.n && !books?.n) return null;
  return JSON.stringify([words, books, read].flatMap((row) => Object.values(row ?? {})));
}

/** Gzipped JSON. Words are rows under one list of column names, to keep the text the phone has to compress short. */
export function encodeSnapshot({ words, ...rest }: Snapshot): Uint8Array {
  const json = JSON.stringify({
    format: FORMAT,
    version: SNAPSHOT_VERSION,
    ...rest,
    words: { columns: WORD_COLUMN_NAMES, rows: words.map((w) => WORD_COLUMN_NAMES.map((c) => w[c])) },
  });
  // A low level, since this runs in JavaScript on the phone.
  return gzipSync(strToU8(json), { level: 3 });
}

/** Throws a `BackupError` unless the file is whole and well formed, so nothing is restored from half of one. */
export function decodeSnapshot(bytes: Uint8Array): Snapshot {
  let data: any;
  try {
    data = JSON.parse(strFromU8(gunzipSync(bytes)));
  } catch {
    throw damaged();
  }
  check(isObject(data) && data.format === FORMAT && Number.isInteger(data.version));
  if (data.version > SNAPSHOT_VERSION) {
    throw new BackupError('newer', 'The backup was made by a newer version of Lex. Update the app to use it.');
  }
  check(isDate(data.createdAt) && isText(data.installId) && isObject(data.words));
  check(data.statsSince == null || isDate(data.statsSince));
  return {
    createdAt: data.createdAt,
    installId: data.installId,
    words: decodeWords(list(data.words.columns), list(data.words.rows)),
    books: list(data.books).map(decodeBook),
    readElsewhere: list(data.readElsewhere).map((r) => {
      check(isObject(r) && isText(r.language));
      return { language: r.language, ...decodeRange(r, 1_000_000) };
    }),
    statsSince: data.statsSince ?? null,
    preferences: Object.fromEntries(
      Object.entries(isObject(data.preferences) ? data.preferences : {}).filter(
        (entry): entry is [string, string] => PREFERENCES.includes(entry[0]) && typeof entry[1] === 'string',
      ),
    ),
  };
}

function decodeWords(columns: unknown[], rows: unknown[]): WordRow[] {
  const fields = WORD_COLUMN_NAMES.map((name) => {
    const at = columns.indexOf(name);
    check(at >= 0 || WORD_COLUMNS[name].missing !== undefined);
    return { name, at, ...WORD_COLUMNS[name] };
  });
  return rows.map((row) => {
    check(Array.isArray(row) && row.length === columns.length);
    const word: Record<string, unknown> = {};
    for (const { name, type, missing, at } of fields) {
      const value = at < 0 ? missing : row[at];
      check(type === 'number' ? Number.isFinite(value) : typeof value === 'string' || (type === 'text?' && value === null));
      word[name] = value;
    }
    check(['seen', 'learning', 'known'].includes(word.status as string));
    return word as unknown as WordRow;
  });
}

function decodeBook(b: unknown): BookProgress {
  check(isObject(b) && isText(b.key) && typeof b.title === 'string' && isText(b.language));
  check(isCount(b.position) && isCount(b.sentenceCount) && (b.openedAt === null || isText(b.openedAt)));
  return {
    key: b.key,
    title: b.title,
    language: b.language,
    position: b.position,
    sentenceCount: b.sentenceCount,
    openedAt: b.openedAt,
    expressions: list(b.expressions).map((e) => {
      check(isObject(e) && isText(e.word) && isCount(e.sentence));
      return { word: e.word, sentence: e.sentence };
    }),
    read: list(b.read).map((r) => decodeRange(r, b.sentenceCount)),
  };
}

function decodeRange(r: unknown, end: number): ReadRange {
  check(isObject(r) && typeof r.day === 'string' && /^\d{4}-\d\d-\d\d$/.test(r.day));
  check(isCount(r.from) && isCount(r.to) && r.from < r.to && r.to <= end);
  return { day: r.day, from: r.from, to: r.to };
}

const damaged = () => new BackupError('damaged', 'The backup file is damaged and cannot be read.');
function check(ok: boolean): asserts ok {
  if (!ok) throw damaged();
}
function list(value: unknown): any[] {
  check(Array.isArray(value));
  return value;
}
const isObject = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v);
