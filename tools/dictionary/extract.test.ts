import { describe, expect, it } from 'vitest';

import { extractGender, extractSenses, extractTableForms, isUsable, type WiktextractRecord } from './extract';

const record = (r: Partial<WiktextractRecord>): WiktextractRecord => ({ word: 'x', pos: 'noun', lang_code: 'es', ...r });

describe('extractSenses', () => {
  it('moves dated senses last and keeps only usage tags', () => {
    const { senses } = extractSenses(
      record({ senses: [{ glosses: ['old'], tags: ['obsolete'] }, { glosses: ['new'], tags: ['feminine', 'Latin-America'] }] }),
    );
    expect(senses).toEqual([['new', ['Latin America']], ['old', ['obsolete']]]);
  });

  it('takes the lemma from the parent gloss of grouped inflections', () => {
    const { links } = extractSenses(
      record({ senses: [{ glosses: ['inflection of casar:', 'second-person singular imperative'], form_of: [{ word: 'casar' }] }] }),
    );
    expect(links).toMatchObject([{ target: 'casar', descr: 'second-person singular imperative of ~' }]);
  });
});

it('reads gender from the headword line', () => {
  const gender = (expansion: string) => extractGender(record({ head_templates: [{ expansion }] }));
  expect(gender('x f (plural xs)')).toBe('f');
  expect(gender('x m or f by sense (plural xs)')).toBe('m/f');
  expect(gender('x f pl')).toBe('f pl');
  expect(gender('x')).toBeNull();
});

it('skips untappable words and table noise', () => {
  expect(isUsable(record({ word: 'por favor' }))).toBe(false);
  expect(isUsable(record({ word: '-mente', pos: 'suffix' }))).toBe(false);
  const forms = [
    { form: 'es-conj', tags: ['inflection-template'], source: 'conjugation' },
    { form: 'me como', tags: ['first-person'], source: 'conjugation' },
    { form: 'como', tags: ['first-person', 'indicative', 'present', 'singular'], source: 'conjugation' },
  ];
  expect(extractTableForms(record({ forms }))).toEqual([
    { form: 'como', descr: 'first-person singular present indicative of ~', source: 'conjugation' },
  ]);
});
