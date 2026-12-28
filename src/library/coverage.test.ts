import { beforeEach, expect, it } from 'vitest';

import type { SqlDriver } from '@/db/driver';
import { openNodeDriver } from '@/db/drivers/node';
import { migrate } from '@/db/schema';
import * as store from '@/db/store';
import { indexBooks } from '@/review/store';

import { coverageLabel, getCoverage } from './coverage';

let db: SqlDriver;
beforeEach(async () => {
  db = openNodeDriver();
  await migrate(db);
});

const addBook = (sourceKey: string, sentences: string[], language = 'es') =>
  store.insertBook(db, {
    sourceId: null,
    sourceKey,
    title: sourceKey,
    author: null,
    language,
    coverPath: null,
    sections: [{ title: null, sentences: sentences.map((text) => ({ text, paragraphStart: true })) }],
  });

it('weighs words by how often they occur, and counts only known ones', async () => {
  const a = await addBook('a', ['El gato come.', 'El perro mira el gato.']); // el x3, gato x2, come, perro, mira
  const b = await addBook('b', ['Luna.']);
  await indexBooks(db);
  expect(await getCoverage(db)).toEqual(new Map([[a, 0], [b, 0]]));

  await store.setWordStatus(db, 'es', 'el', 'known');
  await store.setWordStatus(db, 'es', 'gato', 'learning');
  await store.markSeen(db, 'es', ['come']);
  await store.setWordStatus(db, 'es', 'luna', 'known');
  expect(await getCoverage(db)).toEqual(new Map([[a, 3 / 8], [b, 1]]));

  await store.setWordStatus(db, 'es', 'gato', 'known');
  expect((await getCoverage(db)).get(a)).toBe(5 / 8);
});

it('ignores expressions, whatever their status', async () => {
  const id = await addBook('a', ['Echo de menos el mar.']);
  await indexBooks(db);
  await store.setWordStatus(db, 'es', 'mar', 'known');
  await store.noteExpression(db, 'es', 'echar de menos', id, 0);
  expect((await getCoverage(db)).get(id)).toBe(1 / 5);
  await store.setWordStatus(db, 'es', 'echar de menos', 'known');
  expect((await getCoverage(db)).get(id)).toBe(1 / 5);
});

it('leaves out a book that has not been counted, even if an expression was noted in it', async () => {
  const id = await addBook('a', ['Echo de menos el mar.']);
  await store.noteExpression(db, 'es', 'echar de menos', id, 0);
  await store.noteExpression(db, 'es', 'mar', id, 0);
  await store.setWordStatus(db, 'es', 'mar', 'known');
  expect(await getCoverage(db)).toEqual(new Map());
});

it('leaves out a book without words, and keeps languages apart', async () => {
  await addBook('numbers', ['1984.']);
  const fr = await addBook('fr', ['Pan.'], 'fr');
  await indexBooks(db);
  await store.setWordStatus(db, 'es', 'pan', 'known');
  expect(await getCoverage(db)).toEqual(new Map([[fr, 0]]));
});

it('never rounds up to 100%', () => {
  expect(coverageLabel(0.9996)).toBe('99% known');
  expect(coverageLabel(1)).toBe('100% known');
});
