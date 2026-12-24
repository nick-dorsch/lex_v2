import { expect, it } from 'vitest';

import { sectionLabel } from './sectionLabel';

it('prefers the heading, then short opening lines, then a number', () => {
  expect(sectionLabel({ idx: 3, title: ' Canto II ' })).toBe('Canto II');
  expect(sectionLabel({ idx: 3, title: null }, ['Esgrima', 'con papá'])).toBe('Esgrima con papá');
  expect(sectionLabel({ idx: 3, title: null }, ['Esgrima', 'Y se oyó el espantoso chirrido de las cortinas.'])).toBe('Esgrima');
  expect(sectionLabel({ idx: 3, title: null }, ['Y se oyó el espantoso chirrido de las cortinas al abrirse.'])).toBe('Section 4');
});
