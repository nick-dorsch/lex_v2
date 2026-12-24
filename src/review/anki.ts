import type { DictionaryEntry, DictionaryResult } from '@/dictionary';
import { tokenize } from '@/text';

/**
 * Notes for Anki's text import (File → Import): one note per line, front and back separated
 * by a tab. The header lines tell Anki how to read the file, so nothing has to be chosen in
 * its import dialog.
 */
export function ankiFile(deck: string, notes: string[]): string {
  return ['#separator:tab', '#html:true', '#notetype:Basic', `#deck:${deck}`, '#tags column:3', ...notes, ''].join('\n');
}

export function ankiNote(card: { word: string; example: string | null; dictionary: DictionaryResult | null }): string {
  const front = `<div style="font-size:1.6em"><b>${escape(card.word)}</b></div>${card.example ? `<div>${highlight(card.example, card.word)}</div>` : ''}`;
  return [front, card.dictionary ? definition(card.dictionary) : '', 'lex'].join('\t');
}

/** Where the word occurs in a sentence, as [start, end) character ranges. */
export function occurrences(sentence: string, word: string): [number, number][] {
  return tokenize(sentence).flatMap((t): [number, number][] => (t.normalized === word ? [[t.start, t.end]] : []));
}

function highlight(sentence: string, word: string): string {
  let html = '';
  let at = 0;
  for (const [start, end] of occurrences(sentence, word)) {
    html += `${escape(sentence.slice(at, start))}<b>${escape(sentence.slice(start, end))}</b>`;
    at = end;
  }
  return html + escape(sentence.slice(at));
}

function definition(result: DictionaryResult): string {
  const entry = (e: DictionaryEntry) =>
    `<div><b>${escape(e.headword)}</b> <i>${escape([e.pos, e.gender].filter(Boolean).join(', '))}</i><ol>${e.senses
      .slice(0, 4)
      .map((s) => `<li>${escape(s.gloss)}</li>`)
      .join('')}</ol></div>`;
  return [
    ...result.entries.map(entry),
    ...result.formOf.map((f) => `<div><i>${escape(f.descriptions.join('; '))}</i></div>${f.entries.map(entry).join('')}`),
  ].join('');
}

/** A field must stay on one line and must not be read as markup. */
function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\s+/g, ' ');
}
