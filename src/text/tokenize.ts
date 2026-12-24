export interface Token {
  text: string;
  /** Offsets into the sentence (UTF-16 units, end exclusive). */
  start: number;
  end: number;
  isWord: boolean;
  /** Status key for words (see normalizeWord), null for punctuation and numbers. */
  normalized: string | null;
}

// Alternatives, in order: numbers with separators (1.000.000 / 3,14), words with
// internal apostrophes or hyphens, and runs of anything else that is not whitespace.
const TOKEN =
  /\p{N}+(?:[.,:]\p{N}+)+|[\p{L}\p{M}\p{N}\u00AD]+(?:['’ʼ\-\u2010\u2011][\p{L}\p{M}\p{N}\u00AD]+)*|[^\s\p{L}\p{M}\p{N}\u00AD]+/gu;

// ª and º are letters to Unicode, but only ever ordinal markers here. They are stripped
// first rather than excluded with [^\P{L}ªº]: Hermes mis-evaluates \P inside a negated class.
const ORDINAL_MARKS = /[ªº]/g;
const HAS_LETTER = /\p{L}/u;
const HAS_DIGIT = /\p{N}/u;

/**
 * Key under which a word's status is stored. Typographic apostrophe and hyphen
 * variants are unified so that `l’homme` and `l'homme` are the same word.
 */
export function normalizeWord(surface: string): string {
  return surface
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u00AD/g, '')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/^['-]+|['-]+$/g, '');
}

/** Covers everything but whitespace: a token whose start > previous end is preceded by a space. */
export function tokenize(sentence: string): Token[] {
  return Array.from(sentence.matchAll(TOKEN), (match) => {
    const text = match[0];
    const isWord = HAS_LETTER.test(text.replace(ORDINAL_MARKS, '')) && !HAS_DIGIT.test(text);
    return {
      text,
      start: match.index,
      end: match.index + text.length,
      isWord,
      normalized: isWord ? normalizeWord(text) : null,
    };
  });
}
