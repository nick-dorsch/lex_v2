import { expect, it } from 'vitest';

import type { DictionaryResult } from '@/dictionary';

import { briefGloss } from './gloss';

const comer = { headword: 'comer', pos: 'verb', senses: [{ gloss: 'to eat' }, { gloss: 'to have lunch' }, { gloss: 'to corrode' }] };
const result = (r: Partial<DictionaryResult>): DictionaryResult => ({ word: 'x', match: 'exact', entries: [], formOf: [], ...r });

it('gives the first senses of the word itself', () => {
  expect(briefGloss(result({ entries: [comer] }))).toBe('to eat; to have lunch');
});

it('names the word an inflected form comes from', () => {
  expect(briefGloss(result({ formOf: [{ lemma: 'comer', pos: 'verb', descriptions: [], entries: [comer] }] }))).toBe('comer: to eat; to have lunch');
});

it('has nothing to say about a word that is not found', () => {
  expect(briefGloss(null)).toBeNull();
  expect(briefGloss(result({}))).toBeNull();
});
