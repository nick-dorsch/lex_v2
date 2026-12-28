import type { SqlDriver } from './driver';

/** Ordered migrations; index + 1 is the resulting PRAGMA user_version. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE sources (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    config TEXT NOT NULL,          -- JSON, never contains secrets (those live in secure storage)
    created_at TEXT NOT NULL
  );

  CREATE TABLE books (
    id INTEGER PRIMARY KEY,
    source_id INTEGER REFERENCES sources(id) ON DELETE SET NULL,
    source_key TEXT,
    title TEXT NOT NULL,
    author TEXT,
    language TEXT NOT NULL,
    cover_path TEXT,
    sentence_count INTEGER NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,   -- index of the sentence being read
    imported_at TEXT NOT NULL,
    opened_at TEXT,
    UNIQUE (source_id, source_key)
  );

  CREATE TABLE sections (
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    title TEXT,
    first_sentence INTEGER NOT NULL,
    sentence_count INTEGER NOT NULL,
    PRIMARY KEY (book_id, idx)
  ) WITHOUT ROWID;

  CREATE TABLE sentences (
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,                  -- position within the whole book
    section_idx INTEGER NOT NULL,
    paragraph_start INTEGER NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (book_id, idx)
  ) WITHOUT ROWID;

  -- Vocabulary is keyed by normalised surface form; there are no lemmas.
  CREATE TABLE words (
    language TEXT NOT NULL,
    word TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('seen', 'learning', 'known')),
    seen_count INTEGER NOT NULL DEFAULT 1,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    learning_at TEXT,
    known_at TEXT,
    PRIMARY KEY (language, word)
  ) WITHOUT ROWID;
  CREATE INDEX words_by_status ON words (language, status);

  CREATE TABLE hints (
    key TEXT PRIMARY KEY,
    language TEXT NOT NULL,
    word TEXT NOT NULL,
    model TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) WITHOUT ROWID;

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) WITHOUT ROWID;
  `,
  `
  -- Revision: each learning word is a card, scheduled by when it was last revised.
  ALTER TABLE words ADD COLUMN review_due_at TEXT;                        -- null until first revised
  ALTER TABLE words ADD COLUMN review_interval REAL NOT NULL DEFAULT 0;   -- days; 0 while (re)learning
  ALTER TABLE words ADD COLUMN review_ease REAL NOT NULL DEFAULT 2.5;
  ALTER TABLE words ADD COLUMN review_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE words ADD COLUMN review_lapses INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE words ADD COLUMN review_started_at TEXT;                    -- first revision, for the daily limit on new cards
  ALTER TABLE words ADD COLUMN reviewed_at TEXT;

  -- How often each word occurs in each imported book, and where it first does: cards are
  -- ordered by this, and take their example sentence from it.
  ALTER TABLE books ADD COLUMN words_indexed INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE book_words (
    language TEXT NOT NULL,
    word TEXT NOT NULL,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    count INTEGER NOT NULL,
    first_sentence INTEGER NOT NULL,
    PRIMARY KEY (language, word, book_id)
  ) WITHOUT ROWID;
  CREATE INDEX book_words_by_book ON book_words (book_id);
  `,
  `
  -- Reading stats: each sentence once, on the local day it was first read past. Rows outlive
  -- their book, so deleting one does not undo the reading.
  CREATE TABLE sentences_read (
    book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
    sentence INTEGER NOT NULL,             -- index within the book
    language TEXT NOT NULL,
    day TEXT NOT NULL,                     -- YYYY-MM-DD on the device's clock
    UNIQUE (book_id, sentence)
  );
  CREATE INDEX sentences_read_by_day ON sentences_read (language, day);
  -- Nothing earlier is shown as history: word timestamps from before this may be bulk imports.
  INSERT OR IGNORE INTO settings (key, value) VALUES ('stats_since', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
  `,
];

export async function migrate(db: SqlDriver): Promise<void> {
  await db.exec('PRAGMA foreign_keys = ON');
  const row = await db.get<{ user_version: number }>('PRAGMA user_version');
  for (let v = row?.user_version ?? 0; v < MIGRATIONS.length; v++) {
    await db.transaction(async () => {
      await db.exec(MIGRATIONS[v]);
      await db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}
