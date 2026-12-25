import { describe, expect, it } from 'vitest';

import { headingLength, sectionLabel } from './sectionLabel';

it('prefers the heading, then short opening lines, then a number', () => {
  expect(sectionLabel({ idx: 3, title: ' Canto II ' })).toBe('Canto II');
  expect(sectionLabel({ idx: 3, title: null }, ['Esgrima', 'con papá'])).toBe('Esgrima con papá');
  expect(sectionLabel({ idx: 3, title: null }, ['Esgrima', 'Y se oyó el espantoso chirrido de las cortinas.'])).toBe('Esgrima');
  expect(sectionLabel({ idx: 3, title: null }, ['Y se oyó el espantoso chirrido de las cortinas al abrirse.'])).toBe('Section 4');
});

describe('headingLength', () => {
  it('finds a heading set in the text, over one or two sentences', () => {
    expect(headingLength({ title: 'Esgrima con papá' }, ['Esgrima  con papá', '—Despertad, alteza.'])).toBe(1);
    expect(headingLength({ title: 'CAPÍTULO 1 El viaje' }, ['Capítulo 1', 'El viaje'])).toBe(2);
  });
  it('finds none when there is no title or the section opens with something else', () => {
    expect(headingLength({ title: null }, ['Esgrima con papá'])).toBe(0);
    expect(headingLength({ title: 'FIN' }, ['—¡Pero por Dios bendito!'])).toBe(0);
  });
});
