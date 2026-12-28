import { describe, expect, it } from 'vitest';

import { nearestBox, type Box } from './nearest';

const box = (index: number, left: number, top: number, right: number, bottom: number): Box => ({ index, left, top, right, bottom });
// Two lines: a short dash and two words, then one word.
const boxes = [box(0, 20, 12, 30, 48), box(1, 35, 10, 90, 50), box(3, 95, 10, 160, 50), box(5, 20, 54, 80, 94)];
const at = (x: number, y: number) => nearestBox(x, y, boxes, 20);

describe('nearestBox', () => {
  it('finds the box touched, or the nearest along the line', () => {
    expect(at(100, 30)).toBe(3);
    expect(at(91, 30)).toBe(1);
    expect(at(400, 30)).toBe(3);
    expect(at(400, 70)).toBe(5);
  });

  it('counts a shorter box as part of its line', () => {
    expect(at(22, 5)).toBe(0);
  });

  it('takes a touch just off the text, but not one far from it', () => {
    expect(at(50, 110)).toBe(5);
    expect(at(50, 130)).toBeNull();
    expect(nearestBox(0, 0, [], 20)).toBeNull();
  });
});
