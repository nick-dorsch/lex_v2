import { expect, it } from 'vitest';

import { ankiFile, ankiNote, occurrences } from './anki';

it('finds a word in a sentence whatever its case', () => {
  expect(occurrences('Come el gato; el perro no come.', 'come')).toEqual([
    [0, 4],
    [26, 30],
  ]);
});

it('writes a note on one line, with the word marked in its sentence', () => {
  const note = ankiNote({
    word: 'gato',
    example: 'El gato <negro>\tduerme.',
    dictionary: {
      word: 'gato',
      match: 'exact',
      entries: [{ headword: 'gato', pos: 'noun', gender: 'm', senses: [{ gloss: 'cat' }, { gloss: 'jack\n(tool)' }] }],
      formOf: [],
    },
  });
  expect(note.split('\t')).toEqual([
    '<div style="font-size:1.6em"><b>gato</b></div><div>El <b>gato</b> &lt;negro&gt; duerme.</div>',
    '<div><b>gato</b> <i>noun, m</i><ol><li>cat</li><li>jack (tool)</li></ol></div>',
    'lex',
  ]);
});

it('heads the file so that Anki needs no settings', () => {
  expect(ankiFile('Lex Spanish', ['a\tb\tlex'])).toBe('#separator:tab\n#html:true\n#notetype:Basic\n#deck:Lex Spanish\n#tags column:3\na\tb\tlex\n');
});
