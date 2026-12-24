import { beforeEach, expect, it } from 'vitest';

import type { SqlDriver } from '@/db/driver';
import { openNodeDriver } from '@/db/drivers/node';
import { migrate } from '@/db/schema';
import * as store from '@/db/store';

import { NEW_CARD, schedule } from './schedule';
import { getExample, getReviewCounts, getReviewQueue, indexBooks, recordReview } from './store';

let db: SqlDriver;
const now = new Date('2026-12-25T12:00:00Z');
const options = { now, dayStart: new Date('2026-12-25T00:00:00Z'), newPerDay: 2 };

beforeEach(async () => {
  db = openNodeDriver();
  await migrate(db);
  await store.insertBook(db, {
    sourceId: null,
    sourceKey: 'k',
    title: 'Libro',
    author: null,
    language: 'es',
    coverPath: null,
    sections: [
      {
        title: null,
        sentences: ['El gato come.', 'El perro come y el gato duerme.', 'Come el pájaro.'].map((text) => ({ text, paragraphStart: true })),
      },
    ],
  });
  await indexBooks(db);
  for (const word of ['gato', 'come', 'pájaro', 'luna']) await store.setWordStatus(db, 'es', word, 'learning');
});

const words = async () => {
  const q = await getReviewQueue(db, 'es', options);
  return { due: q.due.map((c) => c.word), fresh: q.fresh.map((c) => c.word) };
};

it('counts each word of a book once, however often it is asked', async () => {
  await indexBooks(db);
  const rows = await db.all<{ word: string; count: number; first: number }>(
    "SELECT word, count, first_sentence AS first FROM book_words WHERE word IN ('come', 'gato', 'pájaro') ORDER BY word",
  );
  expect(rows).toEqual([
    { word: 'come', count: 3, first: 0 },
    { word: 'gato', count: 2, first: 0 },
    { word: 'pájaro', count: 1, first: 2 },
  ]);
});

it('offers the most frequent new words first, up to the daily limit', async () => {
  expect(await words()).toEqual({ due: [], fresh: ['come', 'gato'] });
  expect(await getReviewCounts(db, 'es', options)).toEqual({ due: 0, fresh: 2 });
});

it('brings a revised card back when it is due and counts it against the day', async () => {
  const next = schedule(NEW_CARD, 'again');
  await recordReview(db, 'es', 'come', next, new Date(now.getTime() + next.dueInMinutes * 60_000), now);
  expect(await words()).toEqual({ due: [], fresh: ['gato'] });

  const later = { ...options, now: new Date(now.getTime() + 2 * 60_000) };
  const queue = await getReviewQueue(db, 'es', later);
  expect(queue.due).toEqual([{ word: 'come', frequency: 3, state: { interval: 0, ease: 2.5, count: 1, lapses: 0 } }]);
  expect(await getReviewCounts(db, 'es', later)).toEqual({ due: 1, fresh: 1 });

  const tomorrow = { now: new Date('2026-12-26T09:00:00Z'), dayStart: new Date('2026-12-26T00:00:00Z'), newPerDay: 2 };
  expect((await getReviewQueue(db, 'es', tomorrow)).fresh.map((c) => c.word)).toEqual(['gato', 'pájaro']);
});

it('drops a word from revision once it is known, and starts it afresh if forgotten', async () => {
  const next = schedule(NEW_CARD, 'good');
  await recordReview(db, 'es', 'come', next, now, now);
  await store.setWordStatus(db, 'es', 'come', 'known');
  expect((await words()).due).toEqual([]);
  await store.setWordStatus(db, 'es', 'come', 'learning');
  const tomorrow = { now: new Date('2026-12-26T09:00:00Z'), dayStart: new Date('2026-12-26T00:00:00Z'), newPerDay: 1 };
  expect(await getReviewQueue(db, 'es', tomorrow)).toMatchObject({ due: [], fresh: [{ word: 'come' }] });
});

it('finds a sentence the word occurs in', async () => {
  expect(await getExample(db, 'es', 'pájaro')).toEqual({ text: 'Come el pájaro.', bookTitle: 'Libro' });
  expect(await getExample(db, 'es', 'luna')).toBeNull();
});
