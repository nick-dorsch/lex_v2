import { beforeEach, describe, expect, it } from 'vitest';

import type { SqlDriver } from './driver';
import { openNodeDriver } from './drivers/node';
import { migrate } from './schema';
import * as store from './store';

let db: SqlDriver;
beforeEach(async () => {
  db = openNodeDriver();
  await migrate(db);
});

const book = (): store.NewBook => ({
  sourceId: null,
  sourceKey: 'A/B/b.epub',
  title: 'B',
  author: 'A',
  language: 'es',
  coverPath: null,
  sections: [
    { title: 'Uno', sentences: [{ text: 'Hola.', paragraphStart: true }, { text: 'Adiós.', paragraphStart: false }] },
    { title: null, sentences: Array.from({ length: 250 }, (_, i) => ({ text: `Frase ${i}.`, paragraphStart: i % 3 === 0 })) },
  ],
});

describe('books', () => {
  it('stores sections and globally indexed sentences', async () => {
    const id = await store.insertBook(db, book());
    expect((await store.getBook(db, id))?.sentenceCount).toBe(252);
    expect(await store.getSections(db, id)).toEqual([
      { idx: 0, title: 'Uno', firstSentence: 0, sentenceCount: 2 },
      { idx: 1, title: null, firstSentence: 2, sentenceCount: 250 },
    ]);
    const s = await store.getSentences(db, id, 1, 4);
    expect(s.map((x) => x.text)).toEqual(['Adiós.', 'Frase 0.', 'Frase 1.']);
    expect(s[1]).toMatchObject({ idx: 2, sectionIdx: 1, paragraphStart: true });
  });

  it('migrating twice is a no-op, and deleting a book removes its sentences', async () => {
    await migrate(db);
    const id = await store.insertBook(db, book());
    await store.setPosition(db, id, 7);
    expect((await store.listBooks(db))[0]).toMatchObject({ position: 7 });
    await store.deleteBook(db, id);
    expect(await db.get('SELECT 1 AS x FROM sentences LIMIT 1')).toBeNull();
  });
});

describe('vocabulary', () => {
  it('follows seen -> known on advance, while learning words stay learning', async () => {
    await store.markSeen(db, 'es', ['el', 'gato', 'come', 'el']);
    await store.setWordStatus(db, 'es', 'come', 'learning');
    await store.promoteSeenToKnown(db, 'es', ['el', 'gato', 'come']);
    const statuses = await store.getWordStatuses(db, 'es', ['el', 'gato', 'come', 'pez']);
    expect(Object.fromEntries(statuses)).toEqual({ el: 'known', gato: 'known', come: 'learning' });
    expect(await store.getVocabCounts(db, 'es')).toEqual({ seen: 0, learning: 1, known: 2 });
  });

  it('seeing a word again never downgrades it, and languages are independent', async () => {
    await store.setWordStatus(db, 'es', 'pan', 'known');
    await store.markSeen(db, 'es', ['pan']);
    await store.markSeen(db, 'fr', ['pan']);
    expect((await store.getWordStatuses(db, 'es', ['pan'])).get('pan')).toBe('known');
    expect((await store.getWordStatuses(db, 'fr', ['pan'])).get('pan')).toBe('seen');
  });
});

it('caches hints, sources and settings', async () => {
  await store.putCachedHint(db, { key: 'k', language: 'es', word: 'pan', model: 'm', text: 'bread' });
  expect(await store.getCachedHint(db, 'k')).toBe('bread');
  const id = await store.saveSource(db, { kind: 's3', name: 'R2', config: { bucket: 'b' } });
  await store.saveSource(db, { id, kind: 's3', name: 'R2!', config: { bucket: 'c' } });
  expect(await store.listSources(db)).toEqual([{ id, kind: 's3', name: 'R2!', config: { bucket: 'c' } }]);
  await store.setSetting(db, 'a', '1');
  expect(await store.getSetting(db, 'a')).toBe('1');
});
