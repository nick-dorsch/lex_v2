import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SqlDriver } from '@/db/driver';
import { openNodeDriver } from '@/db/drivers/node';
import { tokenize } from '@/text';

import { buildDictionary } from '../../tools/dictionary/build';
import { lookup } from './lookup';
import { createPhraseFinder, type PhraseFinder } from './phrases';

let dir: string;
let db: SqlDriver;
let finder: PhraseFinder;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'lex-phrases-'));
  const output = path.join(dir, 'es-en.db');
  await buildDictionary({ lang: 'es', input: path.resolve('tools/dictionary/fixtures/es-sample.jsonl'), output });
  db = openNodeDriver(output, { readOnly: true });
  finder = await createPhraseFinder(db);
});

afterAll(async () => {
  await db.close();
  rmSync(dir, { recursive: true });
});

/** The expressions in a sentence, each with the words of the sentence it was found in. */
async function found(sentence: string) {
  const tokens = tokenize(sentence);
  const [matches] = await finder.find([tokens]);
  return matches.map((m) => `${m.key}: ${m.tokens.map((i) => tokens[i].text).join(' ')}`);
}

describe('phrases', () => {
  it('finds an expression written as the dictionary lists it', async () => {
    expect(await found('A lo mejor, comieron en casa.')).toEqual(['a lo mejor: A lo mejor']);
  });
  it('finds a verb expression whatever the form of its verb', async () => {
    expect(await found('Ella dio a luz en casa.')).toEqual(['dar a luz: dio a luz']);
    expect(await found('Ha tenido lugar aquí.')).toEqual(['tener lugar: tenido lugar']);
  });
  it('finds a reflexive expression by its verb, and a verb with pronouns attached', async () => {
    expect(await found('Se dio cuenta.')).toEqual(['darse cuenta: dio cuenta']);
    expect(await found('Seguía dándole vueltas.')).toEqual(['dar vueltas: dándole vueltas']);
  });
  it('lets a word or two come between the verb and the rest, but not between other words', async () => {
    expect(await found('Dio por fin a luz.')).toEqual(['dar a luz: Dio a luz']);
    expect(await found('Dio a la luz.')).toEqual([]);
    expect(await found('Dio, a luz de vela, la casa.')).toEqual([]);
  });
  it('does not find the other words of an expression in another form', async () => {
    expect(await found('A los mejores.')).toEqual([]);
  });
  it('leaves out a verb with only a preposition, and a noun with only its article', async () => {
    expect(await found('La vida es de la casa.')).toEqual([]);
  });
  it('has an entry for each expression', async () => {
    const result = await lookup(db, 'dar a luz');
    expect(result?.entries[0]).toMatchObject({ headword: 'dar a luz', pos: 'verb' });
  });
  it('finds nothing in a dictionary built without expressions', async () => {
    const old = openNodeDriver(':memory:');
    await old.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    expect(await (await createPhraseFinder(old)).find([tokenize('A lo mejor.')])).toEqual([[]]);
    await old.close();
  });
});
