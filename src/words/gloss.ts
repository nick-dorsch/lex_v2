import type { DictionaryEntry, DictionaryResult } from '@/dictionary';

const MAX_SENSES = 2;

/** A one-line meaning for a list. An inflected form is given with the word it comes from: "comer: to eat". */
export function briefGloss(result: DictionaryResult | null): string | null {
  if (!result) return null;
  const [entry] = result.entries;
  if (entry) return meaning(entry);
  const [form] = result.formOf;
  if (!form) return null;
  const gloss = form.entries[0] && meaning(form.entries[0]);
  return gloss ? `${form.lemma}: ${gloss}` : form.lemma;
}

function meaning(entry: DictionaryEntry): string | null {
  return entry.senses.slice(0, MAX_SENSES).map((s) => s.gloss).join('; ') || null;
}
