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
  /**
   * How an expression's words are matched against a text, or null if it is not worth marking.
   * `verb` is the index of the word that is conjugated in a text, or -1.
   */
  phraseWords?(words: string[], pos: string): { words: string[]; verb: number } | null;
  /** The form of a lemma that expressions are listed under ("ponerse" -> "poner"). */
  phraseLemma?(lemma: string): string;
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

/** A reflexive infinitive is matched by its verb alone: "se puso de acuerdo" is "ponerse de acuerdo". */
const spanishLemma = (word: string) => word.replace(/^(.+[aeií]r)se$/, '$1');

/** Multi-word conjunctions, pronouns and the like are grammar, met too often to mark. */
const SPANISH_GRAMMAR = new Set(['conj', 'pron', 'det', 'num', 'particle', 'article', 'contraction']);

/** Expressions made only of these are grammar ("lo que", "para que"), not something to learn as a unit. */
const SPANISH_FUNCTION_WORDS = new Set(
  `a al ante así aun aún bajo como cómo con cual cuál cuando cuándo de del desde donde dónde el ella ellas ello ellos en entre
   es esa ese eso esta este esto ha hay la las le les lo los me mi más muy ni no nos o os para pero por porque que qué quien
   quién se si sí sin sobre su sus te ti tu tus un una uno unas unos y ya yo él tú mí todo toda todos todas muy bien`.split(/\s+/),
);

export const DICTIONARY_LANGUAGES: Record<string, DictionaryLanguage> = {
  es: {
    splitAffixes: splitSpanishClitics,
    phraseLemma: spanishLemma,
    phraseWords: (raw, pos) => {
      if (SPANISH_GRAMMAR.has(pos)) return null;
      const words = raw.map(spanishLemma);
      const verb = pos === 'verb' ? words.findIndex((w) => /[aeií]r$/.test(w)) : -1;
      // "ser de" and "acabar de" are found wherever the verb meets the preposition: too often to mean anything.
      const content = words.filter((w, i) => i !== verb && !SPANISH_FUNCTION_WORDS.has(w)).length;
      // A noun with its article ("la vida") is just the noun.
      if (content < (pos === 'noun' ? 2 : 1)) return null;
      return { words, verb };
    },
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
