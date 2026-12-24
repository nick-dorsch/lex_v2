import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SqlDriver } from '@/db/driver';
import { openNodeDriver } from '@/db/drivers/node';

import { buildDictionary } from '../../tools/dictionary/build';
import { dictionaryMeta, lookup } from './lookup';

let dir: string;
let db: SqlDriver;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'lex-dict-'));
  const output = path.join(dir, 'es-en.db');
  await buildDictionary({ lang: 'es', input: path.resolve('tools/dictionary/fixtures/es-sample.jsonl'), output });
  db = openNodeDriver(output, { readOnly: true });
});

afterAll(async () => {
  await db.close();
  rmSync(dir, { recursive: true });
});

const find = async (word: string) => (await lookup(db, word))!;
const lemmas = async (word: string) => (await find(word)).formOf.map((f) => f.lemma);

describe('lookup', () => {
  it('finds a lemma with gender and glosses', async () => {
    const { match, entries } = await find('casa');
    expect(match).toBe('exact');
    expect(entries[0]).toMatchObject({ headword: 'casa', pos: 'noun', gender: 'f' });
    expect(entries[0].senses[0].gloss).toBe('house');
  });

  it('resolves a verb form to its lemma', async () => {
    const { entries, formOf } = await find('comieron');
    expect(entries).toEqual([]);
    expect(formOf).toHaveLength(1);
    expect(formOf[0]).toMatchObject({
      lemma: 'comer',
      pos: 'verb',
      descriptions: ['third-person plural preterite indicative of comer'],
    });
    expect(formOf[0].entries[0].senses[0].gloss).toBe('to eat');
  });

  it('resolves plurals, and forms of forms', async () => {
    expect((await find('niñas')).formOf[0]).toMatchObject({ lemma: 'niña', descriptions: ['plural of niña'] });
    expect((await find('comidos')).formOf).toContainEqual(
      expect.objectContaining({ lemma: 'comer', descriptions: ['masculine plural of comido'] }),
    );
  });

  it('explains contractions', async () => {
    expect((await find('del')).entries[0]).toMatchObject({ pos: 'contraction' });
  });

  it('returns every reading of an ambiguous form', async () => {
    const como = await find('como');
    expect(como.entries.map((e) => e.pos)).toEqual(['adv', 'conj', 'prep']);
    expect(await lemmas('como')).toEqual(['comer']);
    expect((await lemmas('fue')).sort()).toEqual(['ir', 'ser']);
  });

  it('ignores capitalisation, but shows names only when capitalised', async () => {
    expect((await find('Casa')).entries[0].headword).toBe('casa');
    expect((await find('Casas')).entries.map((e) => e.pos)).toContain('name');
    expect((await find('casas')).entries).toEqual([]);
  });

  it('keeps misspellings and affixes out of better entries', async () => {
    expect(await lemmas('se')).not.toContain('sé');
    expect(await lookup(db, 'mente')).toBeNull();
  });

  it('reads "only used in" glosses as forms', async () => {
    expect((await find('escabulle')).formOf[0]).toMatchObject({
      lemma: 'escabullirse',
      descriptions: ['third-person singular present indicative of escabullirse'],
    });
  });

  it('falls back to accent-insensitive matching', async () => {
    const result = await find('rapido');
    expect(result).toMatchObject({ word: 'rapido', match: 'folded' });
    expect(result.entries[0].headword).toBe('rápido');
  });

  it('uses listed verb+pronoun forms and splits the rest', async () => {
    expect((await find('dámelo')).match).toBe('exact');
    const split = await find('tráemelo');
    expect(split.match).toBe('affix');
    expect(split.formOf[0].lemma).toBe('traer');
    expect(split.formOf[0].descriptions[0]).toMatch(/imperative of traer \+ me \+ lo$/);
    expect((await find('decírselo')).formOf[0].descriptions).toEqual(['decir + se + lo']);
    // Literary: pronoun after a finite verb, with and without the pre-2010 accent.
    expect((await find('comiose')).formOf[0].descriptions[0]).toMatch(/preterite indicative of comer \+ se$/);
    expect((await find('comiéronlo')).formOf[0].lemma).toBe('comer');
  });

  it('matches abbreviations with or without their dot', async () => {
    expect((await find('etc')).entries[0].headword).toBe('etc.');
    expect((await find('etc.')).entries[0].headword).toBe('etc.');
  });

  it('returns null for unknown words', async () => {
    expect(await lookup(db, 'zzzz')).toBeNull();
    expect(await lookup(db, '—')).toBeNull();
    expect(await lookup(db, '')).toBeNull();
  });

  it('exposes build metadata', async () => {
    expect(await dictionaryMeta(db)).toMatchObject({ schemaVersion: 1, language: 'es', nativeLanguage: 'en', license: 'CC BY-SA 4.0' });
  });
});
