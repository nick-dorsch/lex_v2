import type { LanguageConfig } from '../core/language';

// Terminal punctuation plus everything glued to it: closing quotes/brackets and
// further punctuation. A spaced » is included only when it closes (French `Quoi ? »`).
const TERMINATOR = /[.!?…]+(?:[.!?…»”“’"')\]›]|\s»(?![\p{L}\p{N}¿¡]))*/gu;

// Punctuation that may precede the first word of whatever follows a terminator.
const LEADING = /^(?:\s|[«»“”„"'‘’‹›([¿¡—–-]|…|\.{2,})*/u;

const HAS_CONTENT = /[\p{L}\p{N}]/u;
const LOWERCASE = /^\p{Ll}/u;
const DIGIT = /^\p{N}/u;
const LAST_WORD = /[\p{L}\p{M}\p{N}]+$/u;
const INITIAL = /^\p{Lu}$/u;
// Plural abbreviations double the letter: EE. UU., JJ. OO., FF. AA.
const DOUBLED_INITIAL = /^(\p{Lu})\1$/u;
// "1. El viaje", "XIV. De lo que sucedió": numbering at the start of a heading.
const ENUMERATOR = /^[^\p{L}\p{N}]*(?:\p{N}+|[IVXLCDM]+)$/u;
// Listed as an abbreviation, but a capital after it does start a new sentence.
const SENTENCE_FINAL = new Set(['etc']);

/**
 * Rule-based sentence splitter for one paragraph of prose. When a boundary is
 * ambiguous it does not split: an overlong sentence reads better than a fragment.
 * Long sentences are left intact; a soft split on `;`/`:` would post-process the
 * returned array.
 */
export function splitSentences(paragraph: string, lang: LanguageConfig): string[] {
  const text = paragraph.replace(/\s+/g, ' ').trim();
  const abbreviations = new Set(lang.abbreviations);
  const sentences: string[] = [];
  let start = 0;

  for (const match of text.matchAll(TERMINATOR)) {
    const end = match.index + match[0].length;
    const before = text.slice(start, match.index);
    if (HAS_CONTENT.test(before) && isBoundary(before, match[0], text.slice(end), abbreviations)) {
      sentences.push(text.slice(start, end).trim());
      start = end;
    }
  }

  const rest = text.slice(start).trim();
  if (rest) sentences.push(rest);
  return sentences;
}

function isBoundary(
  before: string,
  terminator: string,
  after: string,
  abbreviations: Set<string>,
): boolean {
  // Without a space only a dash or an inverted opener can start a sentence
  // (`dijo.—Vamos`, `¡Ay!¡Qué dolor!`); this also rules out 1.000 and e.g. URLs.
  if (!/^[\s—¿¡]/.test(after)) return false;

  const next = after.replace(LEADING, '');
  // Nothing but punctuation left, or a clause that carries on (`¿Qué? —dijo Juan`).
  if (!HAS_CONTENT.test(next) || LOWERCASE.test(next)) return false;
  if (!/^\.(?!\.)/.test(terminator)) return true;

  const word = LAST_WORD.exec(before)?.[0] ?? '';
  if (DIGIT.test(next) && word.length < 4) return false;
  const lower = word.toLowerCase();
  if (SENTENCE_FINAL.has(lower)) return true;
  return !(
    abbreviations.has(lower) ||
    INITIAL.test(word) ||
    DOUBLED_INITIAL.test(word) ||
    ENUMERATOR.test(before)
  );
}
