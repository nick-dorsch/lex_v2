import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { createGunzip } from 'node:zlib';

// @ts-ignore TS5097: node needs the extension
import { foldKey, INDEXES, SCHEMA, SCHEMA_VERSION, type PackedForm } from '../../src/dictionary/schema.ts';
// @ts-ignore TS5097: node needs the extension
import { DICTIONARY_LANGUAGES } from '../../src/dictionary/languages.ts';
// @ts-ignore TS5097: node needs the extension
import { normalizeWord, tokenize } from '../../src/text/tokenize.ts';
// @ts-ignore TS5097: node needs the extension
import { extractGender, extractSenses, extractTableForms, isPhrase, isUsable } from './extract.ts';
// @ts-ignore TS5097: node needs the extension
import type { FormLink, TableForm, WiktextractRecord } from './extract.ts';
// @ts-ignore TS5097: node needs the extension
import { SOURCES } from './languages.ts';

interface Entry { id: number; key: string; caseDiffers: boolean; dotted: boolean; pos: string; dated: boolean }
interface Link extends FormLink { word: string; key: string; pos: string }
interface PendingForm extends TableForm { lemma: Entry }
interface Word { entries: Entry[]; forms: { packed: PackedForm; weak: boolean }[] }
export interface BuildStats { entries: number; words: number; phrases: number; descriptions: number; records: number }

const CACHE_DIR = '.cache/dictionary';

export async function buildDictionary(options: { lang: string; input: string; output: string }): Promise<BuildStats> {
  const source = SOURCES[options.lang];
  if (!source) throw new Error(`Unknown language "${options.lang}". Known: ${Object.keys(SOURCES).join(', ')}`);

  // Build beside the target so a failed run never leaves a truncated dictionary behind.
  const partial = `${options.output}.partial`;
  mkdirSync(path.dirname(options.output), { recursive: true });
  rmSync(partial, { force: true });
  const db = new DatabaseSync(partial);
  db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; BEGIN;');
  db.exec(SCHEMA);
  const insertEntry = db.prepare('INSERT INTO entry (id, headword, pos, gender, senses) VALUES (?, ?, ?, ?, ?)');

  const entriesByHeadword = new Map<string, Entry[]>();
  const linksByWord = new Map<string, Link[]>();
  const tableForms: PendingForm[] = [];
  let entryCount = 0;
  let records = 0;

  const addEntry = (word: string, pos: string, gender: string | null, senses: unknown, dated: boolean): Entry => {
    const key = wordKey(word);
    const entry: Entry = { id: ++entryCount, key, caseDiffers: word !== word.toLowerCase(), dotted: word.endsWith('.'), pos, dated };
    insertEntry.run(entry.id, word, pos, gender, JSON.stringify(senses));
    push(entriesByHeadword, word, entry);
    return entry;
  };

  const language = DICTIONARY_LANGUAGES[source.code];
  const insertPhrase = db.prepare('INSERT OR IGNORE INTO phrase (first, key, headword, verb) VALUES (?, ?, ?, ?)');
  let phraseCount = 0;
  /** Expressions get an entry like any word, and a row to find them by in a sentence. */
  const addPhrase = (record: WiktextractRecord) => {
    const { senses, dated } = extractSenses(record);
    const raw = tokenize(record.word).flatMap((t: { normalized: string | null }) => (t.normalized ? [t.normalized] : []));
    if (!senses.length || dated || raw.length < 2) return;
    const phrase = language?.phraseWords ? language.phraseWords(raw, record.pos) : { words: raw, verb: -1 };
    if (!phrase) return;
    addEntry(record.word, record.pos, extractGender(record), senses, dated);
    phraseCount += Number(insertPhrase.run(phrase.words[0], phrase.words.join(' '), record.word, phrase.verb).changes);
  };

  for await (const record of readRecords(options.input)) {
    records++;
    if (record.lang_code !== source.code) continue;
    if (isPhrase(record)) addPhrase(record);
    if (!isUsable(record)) continue;
    const { word, pos } = record;
    const { senses, dated, links } = extractSenses(record);
    for (const link of links) {
      if (link.target !== word) push(linksByWord, word, { ...link, word, key: wordKey(word), pos });
    }
    if (!senses.length) continue;
    const lemma = addEntry(word, pos, extractGender(record), senses, dated);
    for (const form of extractTableForms(record)) tableForms.push({ ...form, lemma });
  }

  /** Follows form -> form -> lemma until something with real glosses turns up. */
  const resolve = (target: string, pos: string, seen: Set<string>): Entry[] => {
    if (seen.has(target)) return [];
    seen.add(target);
    const entries = entriesByHeadword.get(target) ?? [];
    const links = linksByWord.get(target) ?? [];
    const samePos = entries.filter((e) => e.pos === pos);
    if (samePos.length) return samePos;
    for (const link of links) {
      const found = link.pos === pos ? resolve(link.target, pos, seen) : [];
      if (found.length) return found;
    }
    // One part of speech only: a form is presented under a single lemma heading.
    if (entries.length) return entries.filter((e) => e.pos === entries[0].pos);
    for (const link of links) {
      const found = resolve(link.target, link.pos, seen);
      if (found.length) return found;
    }
    return [];
  };

  const descriptions = new Map<string, number>();
  const describe = (text: string) => {
    let id = descriptions.get(text);
    if (!id) descriptions.set(text, (id = descriptions.size + 1));
    return id;
  };

  const words = new Map<string, Word>();
  const wordFor = (key: string) => {
    let word = words.get(key);
    if (!word) words.set(key, (word = { entries: [], forms: [] }));
    return word;
  };

  const unresolved = new Map<string, Link[]>();
  for (const links of linksByWord.values()) {
    for (const link of links) {
      const targets = resolve(link.target, link.pos, new Set([link.word]));
      if (!targets.length) {
        push(unresolved, `${link.word}\0${link.pos}`, link);
        continue;
      }
      const direct = (entriesByHeadword.get(link.target) ?? []).includes(targets[0]);
      wordFor(link.key).forms.push({
        packed: [describe(link.descr), direct ? 0 : link.target, ...targets.map((e) => e.id)],
        // SE and a. must not crowd se and a; Ud. and Sr. are what "ud" and "sr" mean.
        weak: link.weak || (link.word.endsWith('.') ? link.key.length === 1 : link.word !== link.word.toLowerCase()),
      });
    }
  }
  // "initialism of tratado de libre comercio" is still a useful definition.
  for (const links of unresolved.values()) {
    const glosses = [...new Set(links.map((l) => l.gloss))].slice(0, 4);
    addEntry(links[0].word, links[0].pos, null, glosses.map((g) => [g]), links.every((l) => l.weak));
  }
  for (const entries of entriesByHeadword.values()) for (const e of entries) wordFor(e.key).entries.push(e);

  const hasOwnPage = new Set(words.keys());
  for (const { form, descr, source: from, lemma } of tableForms) {
    const key = wordKey(form);
    // Conjugation cells are always real forms; other lists include neighbours such as niña -> niño.
    if (key === lemma.key || (from === 'other' && hasOwnPage.has(key))) continue;
    const word = wordFor(key);
    if (hasOwnPage.has(key) && word.forms.some((f) => f.packed.includes(lemma.id, 2))) continue;
    word.forms.push({ packed: [describe(descr), 0, lemma.id], weak: descr.startsWith('alternative') });
  }

  const insertWord = db.prepare('INSERT INTO word (key, fold, entries, forms) VALUES (?, ?, ?, ?)');
  // Sorted inserts fill the b-tree pages completely.
  for (const key of [...words.keys()].sort()) {
    const { entries, forms } = prune(words.get(key)!);
    const fold = foldKey(key);
    insertWord.run(
      key,
      fold === key ? null : fold,
      entries.length ? JSON.stringify(entries.map((e) => e.id)) : null,
      forms.length ? JSON.stringify(forms) : null,
    );
  }
  const insertDescr = db.prepare('INSERT INTO descr (id, text) VALUES (?, ?)');
  for (const [text, id] of descriptions) insertDescr.run(id, text);

  const stats = { entries: entryCount, words: words.size, phrases: phraseCount, descriptions: descriptions.size, records };
  const insertMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
  const meta = {
    schema_version: SCHEMA_VERSION,
    language: source.code,
    native_language: source.native,
    source: 'English Wiktionary via Wiktextract (kaikki.org)',
    source_url: source.url,
    source_date: statSync(options.input).mtime.toISOString().slice(0, 10),
    license: 'CC BY-SA 4.0',
    build_date: new Date().toISOString(),
    entries: stats.entries,
    words: stats.words,
    phrases: stats.phrases,
  };
  for (const [key, value] of Object.entries(meta)) insertMeta.run(key, String(value));
  db.exec(INDEXES);
  db.exec('COMMIT; VACUUM; ANALYZE;');
  db.close();
  renameSync(partial, options.output);
  return stats;
}

/** Tapped tokens never include the final dot of an abbreviation, so "etc." is keyed "etc". */
const wordKey = (word: string) => normalizeWord(word).replace(/\.$/, '');

/** Drops readings that would only distract when the word has better ones. */
function prune({ entries, forms }: Word): { entries: Entry[]; forms: PackedForm[] } {
  const strong = forms.filter((f) => !f.weak);
  const solid = entries.filter((e) => !e.dated && !e.caseDiffers && !e.dotted && e.pos !== 'character' && e.pos !== 'name');
  const hasBetter = solid.length > 0 || strong.length > 0;
  const minor = entries.filter((e) => !solid.includes(e) && !(hasBetter && (e.dotted || e.pos === 'character')));
  const kept = hasBetter ? strong : forms;
  const seen = new Set<string>();
  return {
    entries: [...solid, ...minor],
    forms: kept.map((f) => f.packed).filter((f) => !seen.has(f.join()) && seen.add(f.join())),
  };
}

async function* readRecords(input: string): AsyncGenerator<WiktextractRecord> {
  const file = createReadStream(input);
  const stream = input.endsWith('.gz') ? file.pipe(createGunzip()) : file;
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    if (line) yield JSON.parse(line) as WiktextractRecord;
  }
}

async function download(lang: string): Promise<string> {
  const url = SOURCES[lang]?.url;
  if (!url) throw new Error(`Unknown language "${lang}"`);
  const target = path.join(CACHE_DIR, `kaikki-${lang}.jsonl.gz`);
  if (existsSync(target)) return target;
  mkdirSync(CACHE_DIR, { recursive: true });
  // Node's default of 250 ms per address is too short for this server from far away.
  setDefaultAutoSelectFamilyAttemptTimeout(10_000);
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Download failed: HTTP ${response.status} for ${url}`);
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(`${target}.part`));
  // The builder records the file's mtime as the dump date.
  const modified = new Date(response.headers.get('last-modified') ?? Date.now());
  utimesSync(`${target}.part`, modified, modified);
  renameSync(`${target}.part`, target);
  return target;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      lang: { type: 'string', default: 'es' },
      input: { type: 'string' },
      output: { type: 'string' },
      download: { type: 'boolean', default: false },
    },
  });
  const { lang } = values;
  const input = values.input ?? (values.download ? await download(lang) : undefined);
  if (!input) {
    console.error('Usage: node tools/dictionary/build.ts --lang es (--input <kaikki.jsonl[.gz]> | --download) [--output <file.db>]');
    process.exit(1);
  }
  const output = values.output ?? path.join(CACHE_DIR, `${lang}-${SOURCES[lang]?.native}.db`);
  const started = Date.now();
  const stats = await buildDictionary({ lang, input, output });
  const size = (statSync(output).size / 1e6).toFixed(1);
  console.log(`${output}: ${size} MB in ${((Date.now() - started) / 1000).toFixed(0)}s`, stats);
}
