/** Contract between tools/dictionary (writer) and lookup.ts (reader). */
export const SCHEMA_VERSION = 1;

/** Stands for the lemma in `descr.text`, so "plural of ~" is stored once. */
export const LEMMA_MARK = '~';

/** `entry.senses` JSON: gloss plus optional usage tags. */
export type PackedSense = [gloss: string, tags?: string[]];

/** `word.entries` JSON. */
export type PackedEntries = number[];

/**
 * `word.forms` JSON. `via` is the intermediate word when the form reaches its
 * lemma through another form (comidos -> comido -> comer), else 0.
 */
export type PackedForm = [descrId: number, via: string | 0, ...entryIds: number[]];

export const SCHEMA = `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE entry (
    id INTEGER PRIMARY KEY,
    headword TEXT NOT NULL,
    pos TEXT NOT NULL,
    gender TEXT,
    senses TEXT NOT NULL
  );
  CREATE TABLE descr (id INTEGER PRIMARY KEY, text TEXT NOT NULL);
  CREATE TABLE word (
    key TEXT PRIMARY KEY,
    fold TEXT,
    entries TEXT,
    forms TEXT
  ) WITHOUT ROWID;
`;

/** `fold` is null when equal to `key`, which keeps this index to accented words. */
export const INDEXES = `CREATE INDEX word_fold ON word(fold) WHERE fold IS NOT NULL;`;

/** Accent-insensitive variant of a normalised word ("rápido" -> "rapido"), stored in `word.fold`. */
export function foldKey(key: string): string {
  return key.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
