import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { SqlDriver } from '@/db/driver';
import { openNodeDriver } from '@/db/drivers/node';
import { migrate } from '@/db/schema';
import * as store from '@/db/store';

import { addDays, dayStart, localDay, weekStart } from './days';
import { getStats, recordRead, streaks, trackRead } from './store';

let db: SqlDriver;
let book: { id: number; language: string };
const zone = process.env.TZ;
/** Tuesday, at noon in Madrid. */
const now = new Date('2026-12-29T11:00:00Z');

beforeAll(() => {
  process.env.TZ = 'Europe/Madrid';
});
afterAll(() => {
  if (zone == null) delete process.env.TZ;
  else process.env.TZ = zone;
});

const addBook = async (sourceKey: string) => {
  const sentences = Array.from({ length: 60 }, (_, i) => ({ text: `Frase ${i}.`, paragraphStart: true }));
  const id = await store.insertBook(db, {
    sourceId: null,
    sourceKey,
    title: sourceKey,
    author: null,
    language: 'es',
    coverPath: null,
    sections: [{ title: null, sentences }],
  });
  return { id, language: 'es' };
};

beforeEach(async () => {
  db = openNodeDriver();
  await migrate(db);
  await store.setSetting(db, 'stats_since', '2026-12-16T09:00:00.000Z');
  book = await addBook('uno');
});

const word = (name: string, status: string, learningAt: string | null, knownAt: string | null) =>
  db.run(
    `INSERT INTO words (language, word, status, first_seen_at, last_seen_at, learning_at, known_at) VALUES ('es', ?, ?, '', '', ?, ?)`,
    [name, status, learningAt, knownAt],
  );

it('starts counting when the database is migrated', async () => {
  const fresh = openNodeDriver();
  const before = new Date().toISOString();
  await migrate(fresh);
  const since = await store.getSetting(fresh, 'stats_since');
  expect(since).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  expect(Math.abs(Date.parse(since!) - Date.parse(before))).toBeLessThan(5000);
  const stats = await getStats(fresh, 'es');
  expect(stats).toMatchObject({ today: 0, streak: 0, longestStreak: 0, totals: { known: 0, learning: 0, sentences: 0 } });
  expect(stats.days.filter((d) => d.tracked)).toHaveLength(1);
});

it('counts a sentence once, on the day it was first read', async () => {
  await recordRead(db, book, 0, 3, new Date('2026-12-28T11:00:00Z'));
  await recordRead(db, book, 0, 3, now); // back, and forward again
  await recordRead(db, book, 2, 5, now); // grouped differently this time
  const stats = await getStats(db, 'es', now);
  expect(stats.today).toBe(2);
  expect(stats.days.slice(-2).map((d) => d.sentences)).toEqual([3, 2]);
  expect(stats.totals.sentences).toBe(5);
});

it('counts only what was read either side of a jump', async () => {
  await recordRead(db, book, 0, 2, now);
  await recordRead(db, book, 50, 52, now);
  await recordRead(db, book, 2, 4, now); // back to the chapter left behind
  await recordRead(db, book, 4, 4, now);
  await recordRead(db, book, 4, 1, now);
  expect((await getStats(db, 'es', now)).today).toBe(6);
});

it('keeps the count of a deleted book, and does not confuse it with the next one', async () => {
  await recordRead(db, book, 0, 4, now);
  await store.deleteBook(db, book.id);
  const next = await addBook('dos');
  expect(next.id).toBe(book.id); // SQLite gives the id out again
  await recordRead(db, next, 0, 3, now);
  expect((await getStats(db, 'es', now)).totals.sentences).toBe(7);
});

it('puts reading on the local day, not the UTC one', async () => {
  await recordRead(db, book, 0, 1, new Date('2026-12-28T22:59:00Z')); // 23:59 on the 28th
  await recordRead(db, book, 1, 3, new Date('2026-12-28T23:01:00Z')); // 00:01 on the 29th
  const stats = await getStats(db, 'es', now);
  expect(stats.days.slice(-2)).toEqual([
    { day: '2026-12-28', sentences: 1, tracked: true },
    { day: '2026-12-29', sentences: 2, tracked: true },
  ]);
  expect(stats.days).toHaveLength(14);
  expect(stats.days[0]).toEqual({ day: '2026-12-16', sentences: 0, tracked: true });
});

it('steps over clock changes, months and years a day at a time', () => {
  expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
  expect(addDays('2026-03-29', 1)).toBe('2026-03-30'); // 23 hours
  expect(addDays('2026-10-25', 1)).toBe('2026-10-26'); // 25 hours
  expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  expect(weekStart('2026-12-28')).toBe('2026-12-28');
  expect(weekStart('2027-01-03')).toBe('2026-12-28'); // a Sunday
  expect(localDay(dayStart('2026-03-29'))).toBe('2026-03-29');
});

it('runs a streak through days with enough reading, leaving today open', () => {
  const counts = new Map([
    ['2026-12-20', 10],
    ['2026-12-21', 10],
    ['2026-12-22', 10],
    ['2026-12-23', 10],
    // nothing on the 24th
    ['2026-12-25', 40],
    ['2026-12-26', 9], // too little
    ['2026-12-27', 10],
    ['2026-12-28', 12],
  ]);
  expect(streaks(counts, '2026-12-28')).toEqual({ current: 2, longest: 4 });
  expect(streaks(counts, '2026-12-29')).toEqual({ current: 2, longest: 4 });
  expect(streaks(counts, '2026-12-30')).toEqual({ current: 0, longest: 4 });
  expect(streaks(new Map([...counts, ['2026-12-29', 3]]), '2026-12-29').current).toBe(2);
  expect(streaks(new Map([...counts, ['2026-12-29', 10]]), '2026-12-29').current).toBe(3);
  expect(streaks(new Map(), '2026-12-29')).toEqual({ current: 0, longest: 0 });
});

it('keeps a streak over a clock change and the new year', () => {
  const run = (from: string, n: number) => new Map(Array.from({ length: n }, (_, i) => [addDays(from, i), 10]));
  expect(streaks(run('2026-03-27', 5), '2026-03-31')).toEqual({ current: 5, longest: 5 });
  expect(streaks(run('2026-12-30', 4), '2027-01-02')).toEqual({ current: 4, longest: 4 });
});

it('counts words by the week they changed, ignoring those from before counting began', async () => {
  await word('importada', 'known', null, '2026-12-16T08:59:59.000Z');
  await word('sin-fecha', 'known', null, null);
  await word('domingo', 'known', null, '2026-12-27T22:30:00.000Z'); // 23:30 on Sunday
  await word('lunes', 'known', null, '2026-12-27T23:30:00.000Z'); // 00:30 on Monday
  await word('aprendida', 'known', '2026-12-17T10:00:00.000Z', '2026-12-29T10:00:00.000Z');
  await word('olvidada', 'learning', '2026-12-29T10:00:00.000Z', '2026-12-22T10:00:00.000Z');
  const { weeks, totals } = await getStats(db, 'es', now);
  expect(weeks).toHaveLength(8);
  expect(weeks.slice(-4)).toEqual([
    { week: '2026-12-07', known: 0, learning: 0, tracked: false },
    { week: '2026-12-14', known: 0, learning: 1, tracked: true },
    { week: '2026-12-21', known: 1, learning: 0, tracked: true },
    { week: '2026-12-28', known: 2, learning: 1, tracked: true },
  ]);
  expect(totals).toEqual({ known: 5, learning: 1, sentences: 0 });
});

it('never lets a failure reach the reader', async () => {
  await db.exec('DROP TABLE sentences_read');
  expect(() => trackRead(db, book, 0, 2)).not.toThrow();
  await new Promise((resolve) => setTimeout(resolve, 0)); // an unhandled rejection would fail the run
});
