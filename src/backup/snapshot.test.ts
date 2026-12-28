import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';

import type { SqlDriver } from '@/db/driver';
import { openNodeDriver } from '@/db/drivers/node';
import { migrate } from '@/db/schema';
import * as store from '@/db/store';
import { getExample, getReviewQueue, indexBooks, recordReview } from '@/review/store';
import { getStats, recordRead } from '@/stats/store';

import { applyPendingProgress, mergePosition, mergeSnapshot, mergeWord } from './merge';
import { decodeSnapshot, encodeSnapshot, fingerprint, getPendingBooks, readSnapshot, type BookProgress, type WordRow } from './snapshot';

const now = new Date('2026-12-29T12:00:00Z');

async function open() {
  const db = openNodeDriver();
  await migrate(db);
  return db;
}

async function importBook(db: SqlDriver, key: string, sentences = 100) {
  const id = await store.insertBook(db, {
    sourceId: null,
    sourceKey: key,
    title: key,
    author: null,
    language: 'es',
    coverPath: null,
    sections: [{ title: null, sentences: Array.from({ length: sentences }, (_, i) => ({ text: `Echaba de menos ${i} gatos.`, paragraphStart: true })) }],
  });
  await indexBooks(db);
  await applyPendingProgress(db, id);
  return { id, language: 'es' };
}

/** A phone that has been in use: words, revision, two books and three days of reading. */
let phone: SqlDriver;
let book: { id: number; language: string };
beforeEach(async () => {
  phone = await open();
  await store.setSetting(phone, 'stats_since', '2026-12-20T00:00:00.000Z');
  await store.setSetting(phone, 'review.newPerDay', '50');
  await store.setSetting(phone, 'something.private', 'x');
  book = await importBook(phone, 'A/uno.epub');
  const other = await importBook(phone, 'B/dos.epub');
  await store.markSeen(phone, 'es', ['gatos', 'menos', 'visto']);
  await store.promoteSeenToKnown(phone, 'es', ['menos']);
  await store.setWordStatus(phone, 'es', 'gatos', 'learning');
  await store.setWordStatus(phone, 'es', 'echar de menos', 'learning');
  await store.noteExpression(phone, 'es', 'echar de menos', book.id, 7);
  await recordReview(phone, 'es', 'gatos', { interval: 4, ease: 2.65, count: 3, lapses: 1 }, new Date('2026-12-28T00:00:00Z'), now);
  await recordRead(phone, book, 0, 12, new Date('2026-12-28T12:00:00Z'));
  await recordRead(phone, book, 12, 40, now);
  await recordRead(phone, other, 0, 5, now);
  await store.setPosition(phone, book.id, 40);
});

const transfer = async (from: SqlDriver, at = now) => decodeSnapshot(encodeSnapshot(await readSnapshot(from, 'phone', at)));
const words = (db: SqlDriver) => db.all<WordRow>('SELECT * FROM words ORDER BY language, word');
const dump = async (db: SqlDriver) => ({ ...(await readSnapshot(db, '', now)), preferences: null });

describe('a snapshot', () => {
  it('comes back from the file as it went in, without other settings', async () => {
    const snapshot = await readSnapshot(phone, 'phone', now);
    expect(decodeSnapshot(encodeSnapshot(snapshot))).toEqual(snapshot);
    expect(snapshot.preferences).toEqual({ 'review.newPerDay': '50' });
    expect(snapshot.books).toMatchObject([
      { key: 'B/dos.epub', position: 0, openedAt: null, read: [{ day: '2026-12-29', from: 0, to: 5 }] },
      {
        key: 'A/uno.epub',
        position: 40,
        sentenceCount: 100,
        expressions: [{ word: 'echar de menos', sentence: 7 }],
        read: [{ day: '2026-12-28', from: 0, to: 12 }, { day: '2026-12-29', from: 12, to: 40 }],
      },
    ]);
  });

  it('holds no text of a book, hint or connection', async () => {
    await store.putCachedHint(phone, { key: 'k', language: 'es', word: 'gatos', model: 'm', text: 'HINTTEXT' });
    await store.saveSource(phone, { kind: 's3', name: 'R2', config: { accessKeyId: 'KEYID' } });
    const file = strFromU8(gunzipSync(encodeSnapshot(await readSnapshot(phone, 'phone', now))));
    expect(file).not.toMatch(/Echaba|HINTTEXT|KEYID|something\.private/);
  });

  it('is refused if it is damaged, foreign or from a newer app', async () => {
    const file = encodeSnapshot(await readSnapshot(phone, 'phone', now));
    const json = JSON.parse(strFromU8(gunzipSync(file)));
    const edited = (change: (data: any) => void) => {
      const copy = structuredClone(json);
      change(copy);
      return () => decodeSnapshot(gzipSync(strToU8(JSON.stringify(copy))));
    };
    const damaged = expect.objectContaining({ code: 'damaged' });
    expect(() => decodeSnapshot(file.subarray(0, file.length / 2))).toThrow(damaged);
    expect(() => decodeSnapshot(new Uint8Array())).toThrow(damaged);
    expect(() => decodeSnapshot(strToU8('{}'))).toThrow(damaged);
    expect(edited((d) => (d.format = 'other'))).toThrow(damaged);
    expect(edited((d) => (d.words.rows[0][2] = 'mastered'))).toThrow(damaged);
    expect(edited((d) => d.words.rows[0].pop())).toThrow(damaged);
    expect(edited((d) => (d.books[0].position = -1))).toThrow(damaged);
    expect(edited((d) => (d.books[0].read[0].to = 1e9))).toThrow(damaged);
    expect(edited((d) => (d.version = 2))).toThrow(expect.objectContaining({ code: 'newer' }));
  });

  it('may lack a column added later, or have one not known here', async () => {
    const json = JSON.parse(strFromU8(gunzipSync(encodeSnapshot(await readSnapshot(phone, 'phone', now)))));
    const at = json.words.columns.indexOf('review_ease');
    json.words.columns[at] = 'from_the_future';
    const decoded = decodeSnapshot(gzipSync(strToU8(JSON.stringify(json))));
    expect(decoded.words.every((w) => w.review_ease === 2.5 && !('from_the_future' in w))).toBe(true);
  });
});

it('notices any progress, and only progress', async () => {
  expect(await fingerprint(await open())).toBeNull();
  let mark = await fingerprint(phone);
  await store.putCachedHint(phone, { key: 'k', language: 'es', word: 'gatos', model: 'm', text: 't' });
  expect(await fingerprint(phone)).toBe(mark);
  for (const change of [
    () => store.markSeen(phone, 'es', ['visto']),
    () => store.setWordStatus(phone, 'es', 'visto', 'known'),
    () => store.setWordStatus(phone, 'es', 'visto', 'seen'),
    () => store.setPosition(phone, book.id, 41),
    () => recordRead(phone, book, 40, 41, now),
    () => recordReview(phone, 'es', 'gatos', { interval: 9, ease: 2.65, count: 4, lapses: 1 }, now, now),
  ]) {
    await change();
    const next = await fingerprint(phone);
    expect(next).not.toBe(mark);
    mark = next;
  }
});

describe('restoring on a new install', () => {
  let fresh: SqlDriver;
  beforeEach(async () => {
    fresh = await open();
    expect(await mergeSnapshot(fresh, await transfer(phone))).toEqual({ wordsAdded: 4, wordsUpdated: 0, booksUpdated: 0, booksPending: 2 });
  });

  it('brings back every word and the state of revision', async () => {
    expect(await words(fresh)).toEqual(await words(phone));
    const options = { now, dayStart: new Date('2026-12-29T00:00:00Z'), newPerDay: 50 };
    expect((await getReviewQueue(fresh, 'es', options)).due).toMatchObject([{ word: 'gatos', state: { interval: 4, ease: 2.65, count: 3, lapses: 1 } }]);
    expect(await store.getSetting(fresh, 'review.newPerDay')).toBe('50');
  });

  it('counts the reading before any book is imported', async () => {
    expect(await getStats(fresh, 'es', now)).toEqual(await getStats(phone, 'es', now));
  });

  it('continues each book where it was once it is imported', async () => {
    const { id } = await importBook(fresh, 'A/uno.epub');
    expect(await store.getBook(fresh, id)).toMatchObject({ position: 40, openedAt: (await store.getBook(phone, book.id))!.openedAt });
    expect(await getExample(fresh, 'es', 'echar de menos')).toMatchObject({ text: 'Echaba de menos 7 gatos.' });
    // The reading belongs to the book again, so going over it adds nothing.
    await recordRead(fresh, { id, language: 'es' }, 0, 40, now);
    expect(await getStats(fresh, 'es', now)).toEqual(await getStats(phone, 'es', now));
    expect((await getPendingBooks(fresh)).map((b) => b.key)).toEqual(['B/dos.epub']);
  });

  it('keeps books not imported yet in the next backup', async () => {
    expect(await dump(fresh)).toEqual(await dump(phone));
    await importBook(fresh, 'A/uno.epub');
    const again = await open();
    await mergeSnapshot(again, await transfer(fresh));
    expect(await words(again)).toEqual(await words(phone));
    expect((await getPendingBooks(again)).map((b) => b.position).sort()).toEqual([0, 40]);
  });

  it('changes nothing the second time', async () => {
    const before = await dump(fresh);
    expect(await mergeSnapshot(fresh, await transfer(phone))).toMatchObject({ wordsAdded: 0, wordsUpdated: 0, booksUpdated: 0 });
    expect(await dump(fresh)).toEqual(before);
  });

  it('goes as far through a book whose sentences have changed', async () => {
    const { id } = await importBook(fresh, 'A/uno.epub', 199);
    expect((await store.getBook(fresh, id))?.position).toBe(80);
    expect((await getStats(fresh, 'es', now)).totals.sentences).toBe(45);
  });
});

describe('restoring over existing progress', () => {
  it('changes nothing on the phone that made it, even after a book was deleted', async () => {
    const backup = await transfer(phone);
    const before = await dump(phone);
    await mergeSnapshot(phone, backup);
    expect(await dump(phone)).toEqual(before);

    const stats = await getStats(phone, 'es', now);
    await store.deleteBook(phone, book.id);
    await mergeSnapshot(phone, backup);
    await mergeSnapshot(phone, await transfer(phone));
    expect(await getStats(phone, 'es', now)).toEqual(stats);
    const again = await importBook(phone, 'A/uno.epub');
    expect((await store.getBook(phone, again.id))?.position).toBe(40);
    expect(await getStats(phone, 'es', now)).toEqual(stats);
  });

  it('keeps what was done since', async () => {
    const backup = await transfer(phone, new Date());
    await new Promise((resolve) => setTimeout(resolve, 5));
    await store.setWordStatus(phone, 'es', 'gatos', 'known');
    await store.setWordStatus(phone, 'es', 'nuevo', 'learning');
    await store.setPosition(phone, book.id, 20);
    await recordRead(phone, book, 40, 60, now);
    const before = await dump(phone);
    await mergeSnapshot(phone, backup);
    expect(await dump(phone)).toEqual(before);
  });

  it('adds reading made on both sides, once', async () => {
    const other = await open();
    await store.setSetting(other, 'stats_since', '2026-12-25T00:00:00.000Z');
    const copy = await importBook(other, 'A/uno.epub');
    await recordRead(other, copy, 10, 50, now);
    await mergeSnapshot(other, await transfer(phone));
    const stats = await getStats(other, 'es', now);
    expect(stats.totals.sentences).toBe(50 + 5);
    expect(stats.days.slice(-2).map((d) => d.sentences)).toEqual([12, 43]);
    expect(await store.getSetting(other, 'stats_since')).toBe('2026-12-20T00:00:00.000Z');
  });

  it('is all or nothing', async () => {
    const fresh = await open();
    const snapshot = await transfer(phone);
    snapshot.books[0].read = [{ day: null as unknown as string, from: 0, to: 1 }];
    await expect(mergeSnapshot(fresh, snapshot)).rejects.toThrow();
    expect(await words(fresh)).toEqual([]);
  });
});

describe('mergeWord', () => {
  const word = (over: Partial<WordRow>): WordRow => ({
    language: 'es', word: 'pan', status: 'seen', seen_count: 1, first_seen_at: '2026-05-01T', last_seen_at: '2026-05-01T',
    learning_at: null, known_at: null, review_due_at: null, review_interval: 0, review_ease: 2.5, review_count: 0,
    review_lapses: 0, review_started_at: null, reviewed_at: null, ...over,
  });
  const learning = word({ status: 'learning', learning_at: '2026-06-01T', seen_count: 9, last_seen_at: '2026-06-01T' });
  const revised = word({ ...learning, reviewed_at: '2026-08-01T', review_started_at: '2026-07-01T', review_interval: 12, review_count: 4 });
  const known = word({ status: 'known', learning_at: '2026-06-01T', known_at: '2026-07-15T', first_seen_at: '2026-04-01T' });

  it.each([
    ['learning beats seen', learning, word({}), { status: 'learning', seen_count: 9 }],
    ['a later revision beats having been known', revised, known, { status: 'learning', review_interval: 12, first_seen_at: '2026-04-01T', known_at: '2026-07-15T' }],
    ['known beats the learning before it', known, learning, { status: 'known', seen_count: 9 }],
  ])('%s, whichever side it is on', (_, a, b, expected) => {
    expect(mergeWord(a, b)).toMatchObject(expected);
    expect(mergeWord(b, a)).toEqual(mergeWord(a, b));
  });

  it('leaves the phone to decide between equals', () => {
    const undone = { ...learning, status: 'seen' as const };
    expect(mergeWord(undone, learning).status).toBe('seen');
  });
});

it.each([
  ['the backup, read later', { position: 5, openedAt: '2026-02' }, { position: 50, openedAt: '2026-03' }, 50],
  ['the phone, read later, though less far', { position: 5, openedAt: '2026-04' }, { position: 50, openedAt: '2026-03' }, 5],
  ['the further, if imported since', { position: 5, openedAt: '2026-06', importedAt: '2026-06' }, { position: 50, openedAt: '2026-03' }, 50],
  ['the further, if imported since', { position: 60, openedAt: '2026-06', importedAt: '2026-06' }, { position: 50, openedAt: '2026-03' }, 60],
  ['the phone, if the backup never opened it', { position: 5, openedAt: null }, { position: 0, openedAt: null }, 5],
])('mergePosition takes %s', (_, local, backup, expected) => {
  const progress: BookProgress = { key: 'k', title: 't', language: 'es', sentenceCount: 100, expressions: [], read: [], ...backup };
  expect(mergePosition({ sentenceCount: 100, importedAt: '2026-01', ...local }, progress, '2026-05')).toBe(expected);
});
