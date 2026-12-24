export interface SourceOptions {
  /** ISO 639-1 code, as in Wiktextract's `lang_code`. */
  code: string;
  native: string;
  url: string;
}

const kaikki = (name: string) =>
  `https://kaikki.org/dictionary/${name}/kaikki.org-dictionary-${name}.jsonl.gz`;

/** Adding a language: one line here; optional affix rules go in src/dictionary/languages.ts. */
export const SOURCES: Record<string, SourceOptions> = {
  es: { code: 'es', native: 'en', url: kaikki('Spanish') },
};
