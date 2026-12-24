/**
 * Language registry. Adding a learning language means adding an entry here and
 * building its dictionary (tools/dictionary). Nothing else is language-specific:
 * there is no NLP pipeline, only sentence splitting, word tokenisation and
 * dictionary lookup, all of which take a LanguageConfig.
 */
export interface LanguageConfig {
  /** ISO 639-1 code, lowercase. */
  code: string;
  name: string;
  /** Abbreviations (lowercase, without the trailing dot) that do not end a sentence. */
  abbreviations: string[];
}

export const LANGUAGES: Record<string, LanguageConfig> = {
  es: {
    code: 'es',
    name: 'Spanish',
    abbreviations: ['sr', 'sra', 'srta', 'sres', 'dr', 'dra', 'd', 'dña', 'ud', 'uds', 'vd', 'vds', 'etc', 'pág', 'págs', 'p', 'ej', 'núm', 'cap', 'vol', 'art', 'av', 'gral', 'lic', 'prof', 'st', 'sto', 'sta'],
  },
};

/** v1 has one learning language; this becomes a setting when a second is added. */
export const LEARNING_LANGUAGE = 'es';

/** The language definitions and hints are written in. */
export const NATIVE_LANGUAGE = { code: 'en', name: 'English' };

/** "es-ES" / "es_MX" / "ES" -> "es"; null for blank input. */
export function baseLanguage(tag: string | null | undefined): string | null {
  const t = tag?.trim().toLowerCase().replace(/_/g, '-');
  return t ? t.split('-')[0] : null;
}
