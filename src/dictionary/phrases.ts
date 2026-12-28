import type { SqlDriver } from '@/db/driver';

import { DICTIONARY_LANGUAGES } from './languages';
import { lookup } from './lookup';
import { normalizeWord } from './normalize';
import type { PackedForm, PhraseRow } from './schema';

/** A word of a sentence as the finder needs it: see Token in '@/text'. */
export interface PhraseToken {
  text: string;
  /** Null for punctuation and numbers. */
  normalized: string | null;
}

/** An expression found in a sentence. */
export interface PhraseMatch {
  /** Identifies the expression, whatever form it takes in the text: "echar de menos". `lookup` finds its entry by this. */
  key: string;
  /** As the dictionary lists it. */
  headword: string;
  /** Indices of its words among the sentence's tokens, in order. */
  tokens: number[];
}

export interface PhraseFinder {
  /** The expressions in each sentence. No word belongs to two: the longer expression wins. */
  find(sentences: PhraseToken[][]): Promise<PhraseMatch[][]>;
}

/** Words that may come between a verb and the rest of its expression. */
const MAX_GAP = 2;
const BATCH = 400;

const NONE: PhraseFinder = { find: async (sentences) => sentences.map(() => []) };

/**
 * Finds the dictionary's multi-word expressions in text. A word of the text stands for itself
 * and for the words it is a form of, so "echaba de menos" is found as "echar de menos". What
 * it learns about a word is kept, since a book repeats its words.
 */
export async function createPhraseFinder(db: SqlDriver): Promise<PhraseFinder> {
  // Dictionaries built before expressions were kept have no table of them.
  const table = await db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'phrase'").catch(() => null);
  if (!table) return NONE;
  const code = (await db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'language'"))?.value ?? '';
  const asLemma = DICTIONARY_LANGUAGES[code]?.phraseLemma ?? ((w: string) => w);

  /** By word of the text: the verbs it is a form of, as expressions list them. */
  const readings = new Map<string, string[]>();
  /** By first word: the expressions that start with it. */
  const phrases = new Map<string, PhraseRow[]>();

  async function learn(tokens: PhraseToken[]) {
    const fresh = new Map<string, string>();
    for (const t of tokens) if (t.normalized && !readings.has(t.normalized)) fresh.set(t.normalized, t.text);
    const forms = new Map<string, PackedForm[]>();
    for (const batch of chunks([...fresh.keys()])) {
      const rows = await db.all<{ key: string; forms: string | null }>(
        `SELECT key, forms FROM word WHERE key IN (${batch.map(() => '?').join()})`,
        batch,
      );
      for (const r of rows) forms.set(r.key, JSON.parse(r.forms ?? '[]') as PackedForm[]);
    }
    const headwords = new Map<number, string | null>();
    const ids = [...new Set([...forms.values()].flatMap((list) => list.flatMap(([, , ...entries]) => entries)))];
    for (const batch of chunks(ids)) {
      const rows = await db.all<{ id: number; headword: string; pos: string }>(
        `SELECT id, headword, pos FROM entry WHERE id IN (${batch.map(() => '?').join()})`,
        batch,
      );
      for (const r of rows) headwords.set(r.id, r.pos === 'verb' ? r.headword : null);
    }
    for (const [key, text] of fresh) {
      const known = forms.get(key);
      // A word the dictionary does not have as written may still be found: "tomándole" is tomar.
      const verbs = known
        ? known.flatMap(([, , ...entries]) => entries.map((id) => headwords.get(id) ?? ''))
        : await lookup(db, text).then(
            (r) => r?.formOf.filter((f) => f.pos === 'verb').map((f) => f.lemma) ?? [],
            () => [],
          );
      readings.set(key, [...new Set([asLemma(key), ...verbs.map((l) => asLemma(normalizeWord(l)))])].filter(Boolean));
    }

    const firsts = [...new Set([...fresh.keys()].flatMap((key) => [key, ...readings.get(key)!]))].filter((w) => !phrases.has(w));
    for (const first of firsts) phrases.set(first, []);
    for (const batch of chunks(firsts)) {
      const rows = await db.all<PhraseRow>(`SELECT first, key, headword, verb FROM phrase WHERE first IN (${batch.map(() => '?').join()})`, batch);
      for (const r of rows) phrases.get(r.first)!.push(r);
    }
  }

  function findIn(tokens: PhraseToken[]): PhraseMatch[] {
    /** Token indices of the words. */
    const words = tokens.flatMap((t, i) => (t.normalized ? [i] : []));
    const key = (w: number) => tokens[words[w]].normalized!;
    /** Only the verb of an expression is found in another form than the one it is listed in. */
    const stands = (w: number, word: string, verb: boolean) => (verb ? readings.get(key(w))!.includes(word) : key(w) === word);
    const found: PhraseMatch[] = [];
    for (let w = 0; w < words.length; w++) {
      for (const first of new Set([key(w), ...readings.get(key(w))!])) {
        for (const phrase of phrases.get(first) ?? []) {
          const parts = phrase.key.split(' ');
          if (!stands(w, parts[0], phrase.verb === 0)) continue;
          // Punctuation only comes between the words of an expression that is written with it.
          const unbroken = !/[,;:]/.test(phrase.headword);
          const at = [w];
          for (let p = 1; p < parts.length && at.length === p; p++) {
            const last = at[p - 1];
            const reach = p - 1 === phrase.verb ? MAX_GAP : 0;
            for (let next = last + 1; next <= last + 1 + reach && next < words.length; next++) {
              if (unbroken && words[next] - words[next - 1] > 1) break;
              if (stands(next, parts[p], p === phrase.verb)) {
                at.push(next);
                break;
              }
            }
          }
          if (at.length === parts.length) found.push({ key: normalizeWord(phrase.headword).replace(/\.$/, ''), headword: phrase.headword, tokens: at.map((i) => words[i]) });
        }
      }
    }
    // The expression with most words wins a word that two would claim, then the tighter, then the earlier.
    const span = (m: PhraseMatch) => m.tokens[m.tokens.length - 1] - m.tokens[0];
    found.sort((a, b) => b.tokens.length - a.tokens.length || span(a) - span(b) || a.tokens[0] - b.tokens[0]);
    const taken = new Set<number>();
    const kept = found.filter((m) => {
      if (m.tokens.some((i) => taken.has(i))) return false;
      for (const i of m.tokens) taken.add(i);
      return true;
    });
    return kept.sort((a, b) => a.tokens[0] - b.tokens[0]);
  }

  return {
    async find(sentences) {
      await learn(sentences.flat());
      return sentences.map(findIn);
    },
  };
}

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += BATCH) out.push(items.slice(i, i + BATCH));
  return out;
}
