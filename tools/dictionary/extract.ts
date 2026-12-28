// @ts-ignore TS5097: node needs the extension
import { LEMMA_MARK, type PackedSense } from '../../src/dictionary/schema.ts';

/** The subset of a Wiktextract record the builder reads. */
export interface WiktextractRecord {
  word: string;
  pos: string;
  lang_code: string;
  head_templates?: { expansion?: string }[];
  forms?: { form: string; tags?: string[]; source?: string }[];
  senses?: {
    glosses?: string[];
    tags?: string[];
    form_of?: { word: string }[];
    alt_of?: { word: string }[];
  }[];
}

export interface FormLink {
  target: string;
  /** Contains LEMMA_MARK in place of the target. */
  descr: string;
  /** Misspellings and the like: only worth showing if the word has nothing better. */
  weak: boolean;
  /** Shown as a plain sense if the target has no entry of its own. */
  gloss: string;
}

export interface TableForm {
  form: string;
  descr: string;
  source: 'conjugation' | 'other';
}

const MAX_SENSES = 8;
const MAX_TAGS = 3;
const MAX_GLOSS = 180;

const SKIPPED_POS = new Set(['prefix', 'suffix', 'infix', 'interfix', 'circumfix', 'affix', 'punct', 'symbol']);
const DATED = new Set(['obsolete', 'archaic', 'dated', 'historical', 'rare']);
const WEAK = new Set([
  'obsolete', 'archaic', 'dated', 'rare', 'misspelling', 'nonstandard', 'proscribed', 'pronunciation-spelling', 'Internet',
]);
const USAGE_TAGS = new Set([
  ...DATED, 'transitive', 'intransitive', 'reflexive', 'pronominal', 'reciprocal', 'impersonal', 'auxiliary', 'copulative',
  'colloquial', 'informal', 'formal', 'slang', 'vulgar', 'derogatory', 'offensive', 'euphemistic', 'humorous', 'figuratively',
  'literary', 'poetic', 'regional', 'dialectal', 'nonstandard', 'proscribed', 'uncommon', 'plural-only', 'in-plural',
]);
/** Table cells are described with these tags, in this order. */
const FORM_TAGS = [
  'first-person', 'second-person', 'third-person', 'masculine', 'feminine', 'neuter', 'singular', 'plural', 'with-voseo',
  'present', 'imperfect', 'preterite', 'future', 'past', 'conditional', 'indicative', 'subjunctive', 'imperative',
  'infinitive', 'gerund', 'participle', 'comparative', 'superlative', 'diminutive', 'augmentative', 'alternative',
];
const IGNORED_FORM_TAGS = ['table-tags', 'inflection-template', 'class', 'canonical', 'romanization', 'error-unrecognized-form',
  // Verb+pronoun cells would add ~440k rows; the affix fallback in lookup.ts covers them.
  'combined-form'];

/** Only single words can be tapped, so everything else is dead weight. */
export const isTappable = (word: string) => /^['’]?\p{L}[\p{L}\p{M}'’.·-]*$/u.test(word);

export const isUsable = (r: WiktextractRecord) => isTappable(r.word) && !SKIPPED_POS.has(r.pos);

/** An expression of several words ("echar de menos"), kept so that it can be found in a sentence. */
export const isPhrase = (r: WiktextractRecord) => /\S\s+\S/.test(r.word) && r.pos !== 'name' && !SKIPPED_POS.has(r.pos);

export function extractSenses(record: WiktextractRecord): { senses: PackedSense[]; dated: boolean; links: FormLink[] } {
  const senses: { packed: PackedSense; dated: boolean }[] = [];
  const links: FormLink[] = [];
  for (const { glosses = [], tags = [], form_of, alt_of } of record.senses ?? []) {
    if (!glosses.length) continue;
    const target = (form_of ?? alt_of)?.[0]?.word;
    if (target) {
      const gloss = glosses.at(-1)!.replace(/^only used in .+?, /, '');
      const parent = /^(.*) of .*:$/.test(glosses[0]);
      links.push({
        target,
        // "inflection of comer:" > "first-person singular …" carries the lemma in the parent gloss.
        descr: glosses.length > 1 && parent ? `${gloss} of ${LEMMA_MARK}` : markLemma(gloss, target),
        weak: tags.some((t) => WEAK.has(t)) || /^(inflection of \S+$|name of the letter )/i.test(gloss),
        gloss: clip(joinGlosses(glosses)),
      });
      continue;
    }
    const pronominal = glosses.map(parseOnlyUsedIn);
    if (pronominal.every((l) => l !== null)) {
      links.push(...pronominal);
      continue;
    }
    const usage = tags.filter((t) => USAGE_TAGS.has(t) || /^[A-Z]/.test(t)).slice(0, MAX_TAGS).map((t) => t.replace(/-/g, ' '));
    const gloss = clip(joinGlosses(glosses));
    if (senses.some((s) => s.packed[0] === gloss)) continue;
    senses.push({ packed: usage.length ? [gloss, usage] : [gloss], dated: tags.some((t) => DATED.has(t)) });
  }
  const current = senses.filter((s) => !s.dated);
  const ordered = [...current, ...senses.filter((s) => s.dated)];
  return { senses: ordered.slice(0, MAX_SENSES).map((s) => s.packed), dated: !current.length, links };
}

export function extractGender({ pos, word, head_templates }: WiktextractRecord): string | null {
  if (pos !== 'noun' && pos !== 'name') return null;
  const head = head_templates?.[0]?.expansion;
  if (!head?.startsWith(word)) return null;
  const m = /^ (m or f|f or m|m|f|n|c)\b(?: by sense)?( pl\b)?/.exec(head.slice(word.length));
  return m && m[1].replace(/ or /, '/') + (m[2] ?? '');
}

export function extractTableForms(record: WiktextractRecord): TableForm[] {
  const out: TableForm[] = [];
  for (const { form, tags = [], source } of record.forms ?? []) {
    if (!tags.length || !isTappable(form) || IGNORED_FORM_TAGS.some((t) => tags.includes(t))) continue;
    const words = FORM_TAGS.filter((t) => tags.includes(t)).map((t) => t.replace('with-voseo', 'voseo'));
    out.push({
      form,
      descr: `${words.join(' ') || 'form'} of ${LEMMA_MARK}`,
      source: source === 'conjugation' ? 'conjugation' : 'other',
    });
  }
  return out;
}

/** "only used in se escabulle, third-person … of escabullirse" has no form_of data. */
function parseOnlyUsedIn(gloss: string): FormLink | null {
  const m = /^only used in .+?, (?:syntactic variant of \S+, )?(.+ of )(\S+)$/.exec(gloss);
  return m && { target: m[2], descr: m[1] + LEMMA_MARK, weak: gloss.includes('syntactic variant'), gloss };
}

function markLemma(gloss: string, lemma: string): string {
  const at = gloss.indexOf(` of ${lemma}`);
  if (at < 0) return gloss;
  const start = at + ' of '.length;
  return gloss.slice(0, start) + LEMMA_MARK + gloss.slice(start + lemma.length);
}

function joinGlosses(glosses: string[]): string {
  return glosses.map((g, i) => (i < glosses.length - 1 && !g.endsWith(':') ? `${g}:` : g)).join(' ');
}

function clip(text: string): string {
  if (text.length <= MAX_GLOSS) return text;
  return `${text.slice(0, text.lastIndexOf(' ', MAX_GLOSS))}…`;
}
