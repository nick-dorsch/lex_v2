import { describe, expect, it } from 'vitest';

import { describeWait, NEW_CARD, schedule, type Grade, type ReviewState } from './schedule';

const after = (...grades: Grade[]) => grades.reduce<ReviewState>((state, g) => schedule(state, g), NEW_CARD);

describe('schedule', () => {
  it('starts a new card at a day, or four if it was easy', () => {
    expect(schedule(NEW_CARD, 'good')).toMatchObject({ interval: 1, count: 1, dueInMinutes: 1440 });
    expect(schedule(NEW_CARD, 'easy')).toMatchObject({ interval: 4, ease: 2.65 });
  });

  it('brings a new card back within minutes until it is remembered', () => {
    expect(schedule(NEW_CARD, 'again')).toMatchObject({ interval: 0, ease: 2.5, lapses: 0, dueInMinutes: 1 });
    expect(schedule(NEW_CARD, 'hard')).toMatchObject({ interval: 0, ease: 2.5, lapses: 0, dueInMinutes: 10 });
  });

  it('barely moves a learned card that was hard, and lowers its ease', () => {
    expect(schedule({ interval: 10, ease: 2.5, count: 3, lapses: 0 }, 'hard')).toMatchObject({ interval: 12, ease: 2.35 });
    expect(schedule({ interval: 1, ease: 1.3, count: 3, lapses: 0 }, 'hard')).toMatchObject({ interval: 2, ease: 1.3 });
  });

  it('grows the interval by the ease', () => {
    expect(after('good', 'good').interval).toBe(3);
    expect(after('good', 'good', 'good').interval).toBe(8);
    expect(after('good', 'good', 'good', 'good').interval).toBe(20);
  });

  it('grows faster when easy', () => {
    expect(after('good', 'good', 'easy').interval).toBeGreaterThan(after('good', 'good', 'good').interval);
  });

  it('always moves a learned card further out', () => {
    expect(schedule({ interval: 1, ease: 1.3, count: 5, lapses: 3 }, 'good').interval).toBe(2);
  });

  it('starts again, with less ease, when a learned card is forgotten', () => {
    const lapsed = after('good', 'good', 'again');
    expect(lapsed).toMatchObject({ interval: 0, ease: 2.3, lapses: 1, count: 3, dueInMinutes: 10 });
    expect(schedule(lapsed, 'good').interval).toBe(1);
  });

  it('never lets the ease fall below the floor', () => {
    let state = NEW_CARD;
    for (let i = 0; i < 20; i++) state = schedule(schedule(state, 'good'), 'again');
    expect(state.ease).toBe(1.3);
  });
});

it('describes waits', () => {
  expect([10, 90, 1440, 4 * 1440, 60 * 1440, 550 * 1440].map(describeWait)).toEqual(['10 min', '2 h', '1 d', '4 d', '2 mo', '1.5 y']);
});
