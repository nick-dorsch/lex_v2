import type { SqlDriver } from '@/db/driver';

import { DICTIONARY_LANGUAGES } from './languages';
import { normalizeWord } from './normalize';
import { foldKey, LEMMA_MARK, type PackedEntries, type PackedForm, type PackedSense } from './schema';

export interface DictionarySense {
  gloss: string;
  /** Usage labels such as "transitive", "colloquial", "Mexico". */
  tags?: string[];
}

export interface DictionaryEntry {
  headword: string;
  pos: string;
  /** "m", "f", "m/f", with " pl" for plural-only nouns. */
  gender?: string;
  senses: DictionarySense[];
}

export interface DictionaryForm {
  lemma: string;
  pos: string;
  /** Complete phrases, e.g. "third-person plural preterite indicative of comer". */
  descriptions: string[];
  entries: DictionaryEntry[];
}

export interface DictionaryResult {
  /** The normalised query. */
  word: string;
  /** How the word was found; anything but "exact" is a guess worth hinting at in the UI. */
  match: 'exact' | 'folded' | 'affix';
  /** Entries for this very form. */
  entries: DictionaryEntry[];
  /** Lemmas this form is an inflection or variant of. */
  formOf: DictionaryForm[];
}

export interface DictionaryMeta {
  schemaVersion: number;
  language: string;
  nativeLanguage: string;
  source: string;
  sourceDate: string | null;
  license: string;
  buildDate: string;
  entries: number;
  words: number;
}

const MAX_ENTRIES = 6;
const MAX_FORMS = 4;
const MAX_DESCRIPTIONS = 3;

interface WordRow {
  key: string;
  entries: string | null;
  forms: string | null;
}
interface EntryRow {
  id: number;
  headword: string;
  pos: string;
  gender: string | null;
  senses: string;
}
type Readings = Pick<DictionaryResult, 'entries' | 'formOf'>;

/** Looks up a word exactly as it appears in the text. */
export async function lookup(db: SqlDriver, surface: string): Promise<DictionaryResult | null> {
  const word = normalizeWord(surface).replace(/\.$/, '');
  if (!word) return null;
  const capitalised = surface.normalize('NFC').replace(/^[^\p{L}]+/u, '').slice(0, 1) !== word.slice(0, 1);
  const found = (match: DictionaryResult['match'], r: Readings): DictionaryResult => ({
    word,
    match,
    ...present(r, capitalised),
  });

  const exact = await db.all<WordRow>('SELECT key, entries, forms FROM word WHERE key = ?', [word]);
  if (exact.length) return found('exact', await readings(db, exact));

  const fold = foldKey(word);
  const byAffix = async () => {
    const r = await lookupAffixed(db, word);
    return r && found('affix', r);
  };
  const byFold = async () => {
    const rows = await db.all<WordRow>(
      `SELECT key, entries, forms FROM word WHERE key = ?
       UNION ALL SELECT key, entries, forms FROM word WHERE fold = ? LIMIT 4`,
      [fold, fold],
    );
    return rows.length ? found('folded', await readings(db, rows)) : null;
  };
  // An accent on the page is evidence: hállase is halla + se, not a misspelt hallase.
  return word === fold ? ((await byFold()) ?? byAffix()) : ((await byAffix()) ?? byFold());
}

export async function dictionaryMeta(db: SqlDriver): Promise<DictionaryMeta> {
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM meta');
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    schemaVersion: Number(m.schema_version),
    language: m.language,
    nativeLanguage: m.native_language,
    source: m.source,
    sourceDate: m.source_date ?? null,
    license: m.license,
    buildDate: m.build_date,
    entries: Number(m.entries),
    words: Number(m.words),
  };
}

async function lookupAffixed(db: SqlDriver, word: string): Promise<Readings | null> {
  const row = await db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'language'");
  const language = DICTIONARY_LANGUAGES[row?.value ?? ''];
  for (const { bases, affixes } of language?.splitAffixes?.(word) ?? []) {
    const suffix = affixes.map((a) => ` + ${a}`).join('');
    for (const base of bases) {
      const rows = await db.all<WordRow>('SELECT key, entries, forms FROM word WHERE key = ?', [base]);
      if (!rows.length) continue;
      const { entries, formOf } = await readings(db, rows);
      const fit = (reading: { pos: string; headword: string; description?: string }) =>
        language.affixFit?.(word, affixes, reading) ?? 1;
      const candidates = [
        ...entries.map((e) => ({ lemma: e.headword, pos: e.pos, entries: [e], fits: [{ text: e.headword, fit: fit(e) }] })),
        ...formOf.map(({ descriptions, ...f }) => ({
          ...f,
          fits: descriptions.map((text) => ({ text, fit: fit({ pos: f.pos, headword: f.lemma, description: text }) })),
        })),
      ];
      const result = candidates
        .map((c) => ({ ...c, fits: c.fits.filter((d) => d.fit > 0).sort((x, y) => y.fit - x.fit) }))
        .filter((c) => c.fits.length)
        .sort((x, y) => y.fits[0].fit - x.fits[0].fit)
        .map(({ fits, ...form }): DictionaryForm => ({ ...form, descriptions: fits.map((d) => d.text + suffix) }));
      if (result.length) return { entries: [], formOf: result };
    }
  }
  return null;
}

async function readings(db: SqlDriver, rows: WordRow[]): Promise<Readings> {
  const direct = rows.flatMap((r) => JSON.parse(r.entries ?? '[]') as PackedEntries);
  const forms = rows.flatMap((r) => JSON.parse(r.forms ?? '[]') as PackedForm[]);
  const entries = await byId<EntryRow>(db, 'entry', [...direct, ...forms.flatMap(([, , ...ids]) => ids)]);
  const descriptions = await byId<{ id: number; text: string }>(db, 'descr', forms.map((f) => f[0]));

  const formOf = new Map<string, DictionaryForm>();
  for (const [descrId, via, ...ids] of forms) {
    const targets = ids.map((id) => entries.get(id)!);
    const { headword: lemma, pos } = targets[0];
    const id = `${lemma}\0${pos}`;
    let form = formOf.get(id);
    if (!form) formOf.set(id, (form = { lemma, pos, descriptions: [], entries: targets.map(toEntry) }));
    const text = descriptions.get(descrId)!.text.replace(LEMMA_MARK, via || lemma);
    if (!form.descriptions.includes(text)) form.descriptions.push(text);
  }
  return { entries: [...new Set(direct)].map((id) => toEntry(entries.get(id)!)), formOf: [...formOf.values()] };
}

async function byId<T extends { id: number }>(db: SqlDriver, table: 'entry' | 'descr', ids: number[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<number, T>();
  const rows = await db.all<T>(`SELECT * FROM ${table} WHERE id IN (${unique.map(() => '?').join()})`, unique);
  return new Map(rows.map((r) => [r.id, r]));
}

function toEntry(row: EntryRow): DictionaryEntry {
  return {
    headword: row.headword,
    pos: row.pos,
    ...(row.gender ? { gender: row.gender } : null),
    senses: (JSON.parse(row.senses) as PackedSense[]).map(([gloss, tags]) => (tags ? { gloss, tags } : { gloss })),
  };
}

/** Trims for display. Names and abbreviations (Casas, A) only matter if the text capitalised the word. */
function present({ entries, formOf }: Readings, capitalised: boolean): Readings {
  const isName = (e: DictionaryEntry) => e.pos === 'name' || /^\p{Lu}/u.test(e.headword);
  const common = entries.filter((e) => !isName(e));
  const names = entries.filter(isName);
  const showNames = capitalised || !(common.length || formOf.length);
  return {
    entries: [...common, ...(showNames ? names : [])].slice(0, MAX_ENTRIES),
    formOf: formOf
      .slice(0, MAX_FORMS)
      .map((f) => ({ ...f, descriptions: f.descriptions.slice(0, MAX_DESCRIPTIONS) })),
  };
}
