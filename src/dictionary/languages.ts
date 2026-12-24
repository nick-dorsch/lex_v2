export interface AffixSplit {
  /** Candidate spellings of the word without its affixes, best first. */
  bases: string[];
  affixes: string[];
}

export interface DictionaryLanguage {
  /** Last-resort splits for words missing from the dictionary, best first. */
  splitAffixes?(word: string): AffixSplit[];
  /** How well a reading of the base explains the affixes in `word`: 0 = impossible, higher = likelier. */
  affixFit?(
    word: string,
    affixes: string[],
    reading: { pos: string; headword: string; description?: string },
  ): number;
}

/**
 * Wiktionary covers most verb+pronoun forms (decirle, dámelo) but not all
 * two-pronoun ones (tráemelo), and the builder skips the rarer table-only ones.
 */
const SPANISH_CLITICS = /^(.{2,}?)(me|te|se|nos|os)?(me|te|nos|os|se|les|las|los|le|la|lo)$/;

const unstress = (s: string) => s.replace(/[áéíóú]/g, (c) => 'aeiou'['áéíóú'.indexOf(c)]);

function splitSpanishClitics(word: string): AffixSplit[] {
  const m = SPANISH_CLITICS.exec(word);
  if (!m) return [];
  const [, stem, first, last] = m;
  const split = (base: string, affixes: string[]): AffixSplit => {
    // Stress on the last syllable is the verb's own accent (preguntó-le); elsewhere the
    // pronouns caused it (tráe-me).
    const bases = /[áéíóú]$/.test(base) ? [base, unstress(base)] : [unstress(base), base];
    // Current spelling leaves the accent out (sentose = sentó + se).
    if (/[eio]$/.test(base)) bases.push(base.slice(0, -1) + { e: 'é', i: 'í', o: 'ó' }[base.at(-1) as 'e' | 'i' | 'o']);
    // -mos drops its s before nos/se (vámonos), and -d drops before os (sentaos).
    if (/mo$/.test(base) && /^(nos|se)$/.test(affixes[0])) bases.unshift(unstress(base) + 's');
    if (affixes[0] === 'os') bases.unshift(unstress(base) + 'd');
    return { bases: [...new Set(bases)], affixes };
  };
  return first ? [split(stem, [first, last]), split(stem + first, [last])] : [split(stem, [last])];
}

export const DICTIONARY_LANGUAGES: Record<string, DictionaryLanguage> = {
  es: {
    splitAffixes: splitSpanishClitics,
    affixFit: (word, affixes, { pos, headword, description }) => {
      if (pos !== 'verb') return 0;
      if (!description) return /[aeií]r$/.test(headword) ? 2 : 0;
      if (/\b(gerund|infinitive)\b/.test(description)) return 2;
      const selfCommand = affixes.includes('se') && description.startsWith('second-person');
      if (/\bimperative\b/.test(description)) return selfCommand ? 0 : 2;
      // Older prose attaches pronouns to any finite verb (díjole, sentose). A written accent
      // or a preterite is what tells those apart from words that merely end in -la or -se.
      return /[áéíóú]/.test(word) || /\bpreterite\b/.test(description) ? 1 : 0;
    },
  },
};
