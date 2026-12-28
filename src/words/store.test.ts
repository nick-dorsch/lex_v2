import { beforeEach, describe, expect, it } from 'vitest';

import type { SqlDriver } from '@/db/driver';
import { openNodeDriver } from '@/db/drivers/node';
import { migrate } from '@/db/schema';
import * as store from '@/db/store';
import { NEW_CARD, schedule } from '@/review/schedule';
import { getReviewQueue, indexBooks, recordReview } from '@/review/store';

import { changeStatus, countWords, globFor, listWords, type WordCursor, type WordFilter } from './store';

let db: SqlDriver;
let bookId: number;
const base: WordFilter = { search: '', status: 'learning', bookId: null, expressions: false, sort: 'alphabetical' };

const words = async (filter: Partial<WordFilter> = {}) => (await listWords(db, 'es', { ...base, ...filter })).rows.map((r) => r.word);

/** Every page in turn. */
async function pages(filter: Partial<WordFilter>, limit: number, between: (seen: string[]) => Promise<void> = async () => {}) {
  const out: string[] = [];
  let after: WordCursor | null = null;
  do {
    const page = await listWords(db, 'es', { ...base, ...filter }, after, limit);
    out.push(...page.rows.map((r) => r.word));
    after = page.next;
    await between(out);
  } while (after);
  return out;
}

const stamp = (word: string, column: string, at: string) => db.run(`UPDATE words SET ${column} = ? WHERE word = ?`, [at, word]);

beforeEach(async () => {
  db = openNodeDriver();
  await migrate(db);
  bookId = await store.insertBook(db, {
    sourceId: null,
    sourceKey: 'k',
    title: 'Libro',
    author: null,
    language: 'es',
    coverPath: null,
    sections: [{ title: null, sentences: ['El gato come.', 'El perro come y el gato come.', 'Hace falta un árbol.'].map((text) => ({ text, paragraphStart: true })) }],
  });
  await indexBooks(db);
  for (const w of ['zorro', 'árbol', 'come', 'gato', 'ñu', 'nube', 'acomodar', 'hacer falta']) await store.setWordStatus(db, 'es', w, 'learning');
  for (const w of ['perro', 'el']) await store.setWordStatus(db, 'es', w, 'known');
  await store.markSeen(db, 'es', ['un']);
  await store.setWordStatus(db, 'fr', 'chat', 'learning');
});

describe('sorting', () => {
  it('puts accented letters where a dictionary does', async () => {
    expect(await words()).toEqual(['acomodar', 'árbol', 'come', 'gato', 'hacer falta', 'nube', 'ñu', 'zorro']);
  });

  it('puts the words changed most recently first', async () => {
    await db.run("UPDATE words SET first_seen_at = '2026-01-01', learning_at = '2026-01-02' WHERE status = 'learning'");
    await stamp('gato', 'learning_at', '2026-03-01');
    await stamp('come', 'learning_at', '2026-02-01');
    expect((await words({ sort: 'recent' })).slice(0, 3)).toEqual(['gato', 'come', 'acomodar']);
  });

  it('puts the most frequent words of the chosen book first', async () => {
    const { rows } = await listWords(db, 'es', { ...base, bookId, sort: 'frequency' });
    expect(rows.map((r) => [r.word, r.count])).toEqual([['come', 3], ['gato', 2], ['árbol', 1]]);
    expect(await words({ sort: 'frequency' })).toEqual(await words());
  });
});

describe('filtering', () => {
  it('by status, book and expressions', async () => {
    expect(await words({ status: 'known' })).toEqual(['el', 'perro']);
    expect(await words({ status: 'seen' })).toEqual(['un']);
    expect(await words({ status: 'all' })).toHaveLength(11);
    expect(await words({ status: 'all', bookId })).toEqual(['árbol', 'come', 'el', 'gato', 'perro', 'un']);
    expect(await words({ expressions: true })).toEqual(['hacer falta']);
    await store.noteExpression(db, 'es', 'hacer falta', bookId, 2);
    expect(await words({ expressions: true, bookId })).toEqual(['hacer falta']);
  });

  it('counts what matches, by status', async () => {
    expect(await countWords(db, 'es', base)).toEqual({ seen: 1, learning: 8, known: 2 });
    expect(await countWords(db, 'es', { ...base, bookId })).toEqual({ seen: 1, learning: 3, known: 2 });
    expect(await countWords(db, 'es', { ...base, search: 'o', status: 'all' })).toEqual({ seen: 0, learning: 5, known: 1 });
  });
});

describe('searching', () => {
  it('finds text anywhere in a word, words starting with it first', async () => {
    expect(await words({ search: 'com' })).toEqual(['come', 'acomodar']);
    expect(await pages({ search: 'o' }, 1)).toEqual(await words({ search: 'o' }));
  });

  it('forgives missing accents, but not wrong ones', async () => {
    expect(await words({ search: 'ARBOL' })).toEqual(['árbol']);
    expect(await words({ search: 'árb' })).toEqual(['árbol']);
    expect(await words({ search: 'nú' })).toEqual([]);
    expect(await words({ search: 'nu' })).toEqual(['nube', 'ñu']);
  });

  it('finds expressions, however they are spaced', async () => {
    expect(await words({ search: ' hacer  fal ' })).toEqual(['hacer falta']);
  });

  it('takes wildcards literally', async () => {
    for (const search of ['*', '?', '[a-z]', ']', '%', "'"]) expect(await words({ search: `g${search}t` })).toEqual([]);
    expect(globFor('  ')).toBe('');
  });
});

describe('paging', () => {
  it('covers the list once in every sort', async () => {
    // The same moment for all: ties must not be lost between pages.
    await db.run("UPDATE words SET first_seen_at = '2026-01-01', learning_at = '2026-01-01'");
    for (const sort of ['alphabetical', 'recent'] as const) {
      expect(await pages({ sort }, 3)).toEqual(await words({ sort }));
    }
    expect(await pages({ sort: 'frequency', bookId, status: 'all' }, 2)).toEqual(await words({ sort: 'frequency', bookId, status: 'all' }));
    expect((await listWords(db, 'es', base, null, 8)).next).toBeNull();
  });

  it('skips nothing when words already listed leave the filter', async () => {
    const all = await words();
    expect(await pages({}, 3, async (seen) => changeStatus(db, 'es', seen[seen.length - 1], 'known'))).toEqual(all);
  });
});

describe('changing status', () => {
  const options = { now: new Date('2026-12-25T12:00:00Z'), dayStart: new Date('2026-12-25T00:00:00Z'), newPerDay: 50 };
  const queue = async () => {
    const q = await getReviewQueue(db, 'es', options);
    return { due: q.due.map((c) => c.word), fresh: q.fresh.map((c) => c.word) };
  };

  for (const away of ['seen', 'known'] as const) {
    it(`takes a word made ${away} out of revision, and starts it afresh if learned again`, async () => {
      await recordReview(db, 'es', 'come', schedule(NEW_CARD, 'good'), options.now, options.now);
      expect((await queue()).due).toEqual(['come']);
      await changeStatus(db, 'es', 'come', away);
      const without = await queue();
      expect([...without.due, ...without.fresh]).not.toContain('come');
      await changeStatus(db, 'es', 'come', 'learning');
      const again = await queue();
      expect(again.due).toEqual([]);
      expect(again.fresh).toContain('come');
    });
  }
});
