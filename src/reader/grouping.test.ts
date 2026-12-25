import { describe, expect, it } from 'vitest';

import type { Sentence } from '@/db/store';

import { groupSize, previousGroupStart } from './grouping';

const book = (texts: (string | [string, number])[]): Sentence[] =>
  texts.map((t, idx) => ({ idx, sectionIdx: typeof t === 'string' ? 0 : t[1], paragraphStart: true, text: typeof t === 'string' ? t : t[0] }));
const long = 'x'.repeat(130);

describe('groupSize', () => {
  it('shows a long sentence alone and short ones together', () => {
    const s = book([long, '—¿Sí?', '—No.', '—Bueno.', long]);
    expect(groupSize(s, 0)).toBe(1);
    expect(groupSize(s, 1)).toBe(3);
  });
  it('stops at the character budget, the count limit and the end of a section', () => {
    expect(groupSize(book(['a'.repeat(70), 'b'.repeat(60)]), 0)).toBe(1);
    expect(groupSize(book(['a', 'b', 'c', 'd', 'e', 'f']), 0)).toBe(4);
    expect(groupSize(book([['a', 0], ['b', 1]]), 0)).toBe(1);
  });
});

describe('previousGroupStart', () => {
  it('returns to the start of the group just read', () => {
    const s = book([long, '—¿Sí?', '—No.', '—Bueno.', long]);
    expect(previousGroupStart(s, 4)).toBe(1);
    expect(previousGroupStart(s, 1)).toBe(0);
    expect(previousGroupStart(s, 0)).toBeNull();
  });
});

describe('breaks', () => {
  it('keeps a heading apart from the text under it', () => {
    const s = book(['Promesas', '—¿Sí?', '—No.', long]);
    const breaks = new Set([1]);
    expect(groupSize(s, 0, breaks)).toBe(1);
    expect(groupSize(s, 1, breaks)).toBe(2);
    expect(previousGroupStart(s, 1, breaks)).toBe(0);
    expect(previousGroupStart(s, 3, breaks)).toBe(1);
  });
});
