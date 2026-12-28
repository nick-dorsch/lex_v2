import type { SqlDriver } from '@/db/driver';
import { getSetting, getVocabCounts } from '@/db/store';

import { addDays, dayStart, localDay, weekStart, type Day } from './days';

/** Sentences read for a day to count towards a streak: a couple of minutes, but not a stray swipe. */
export const STREAK_MINIMUM = 10;
export const CHART_DAYS = 14;
export const CHART_WEEKS = 8;

/** When counting began, set by the migration that added it. */
const SINCE = 'stats_since';

export interface DayCount {
  day: Day;
  sentences: number;
  /** False for days before counting began, about which nothing is known. */
  tracked: boolean;
}

export interface WeekCount {
  /** Its Monday. */
  week: Day;
  known: number;
  learning: number;
  tracked: boolean;
}

export interface Stats {
  /** The day counting began. */
  since: Day;
  today: number;
  streak: number;
  longestStreak: number;
  /** Oldest first, ending today. */
  days: DayCount[];
  /** Oldest first, ending with the current week. */
  weeks: WeekCount[];
  totals: { known: number; learning: number; sentences: number };
}

/**
 * Counts the sentences from <= idx < to of a book as read. A sentence counts once, on the day
 * it is first swiped past: reading it again adds nothing, and neither does jumping over it.
 */
export async function recordRead(
  db: SqlDriver,
  book: { id: number; language: string },
  from: number,
  to: number,
  now = new Date(),
): Promise<void> {
  if (to <= from) return;
  const day = localDay(now);
  const rows = Array.from({ length: to - from }, (_, i) => [book.id, from + i, book.language, day]);
  await db.run(
    `INSERT OR IGNORE INTO sentences_read (book_id, sentence, language, day) VALUES ${rows.map(() => '(?, ?, ?, ?)').join(', ')}`,
    rows.flat(),
  );
}

/** For the reader: counts in the background, and a failure is nobody's problem. */
export function trackRead(db: SqlDriver, book: { id: number; language: string }, from: number, to: number): void {
  recordRead(db, book, from, to).catch(() => {});
}

/**
 * Consecutive days on which enough was read. The current streak runs up to today, or up to
 * yesterday while today can still be added to it.
 */
export function streaks(counts: ReadonlyMap<Day, number>, today: Day): { current: number; longest: number } {
  const counted = (day: Day) => (counts.get(day) ?? 0) >= STREAK_MINIMUM;
  let current = 0;
  for (let day = counted(today) ? today : addDays(today, -1); counted(day); day = addDays(day, -1)) current++;

  let longest = 0;
  let run = 0;
  let previous: Day | null = null;
  for (const day of [...counts.keys()].filter(counted).sort()) {
    run = previous != null && addDays(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  return { current, longest };
}

/** When words reached a status, by week. Nothing before `since` is looked at: older timestamps include bulk imports. */
async function wordsByWeek(db: SqlDriver, language: string, status: 'known' | 'learning', since: string): Promise<Map<Day, number>> {
  // A word counts as known only while it still is; one added to learning was added, whatever became of it.
  const rows = await db.all<{ at: string }>(
    status === 'known'
      ? "SELECT known_at AS at FROM words WHERE language = ? AND status = 'known' AND known_at >= ?"
      : 'SELECT learning_at AS at FROM words WHERE language = ? AND learning_at >= ?',
    [language, since],
  );
  const weeks = new Map<Day, number>();
  for (const { at } of rows) {
    const week = weekStart(localDay(new Date(at)));
    weeks.set(week, (weeks.get(week) ?? 0) + 1);
  }
  return weeks;
}

export async function getStats(db: SqlDriver, language: string, now = new Date()): Promise<Stats> {
  const today = localDay(now);
  const rows = await db.all<{ day: Day; n: number }>(
    'SELECT day, COUNT(*) AS n FROM sentences_read WHERE language = ? GROUP BY day ORDER BY day',
    [language],
  );
  const counts = new Map(rows.map((r) => [r.day, r.n]));

  const started = (await getSetting(db, SINCE)) ?? (rows.length > 0 ? dayStart(rows[0].day) : now).toISOString();
  const since = localDay(new Date(started));

  const thisWeek = weekStart(today);
  const firstWeek = addDays(thisWeek, -7 * (CHART_WEEKS - 1));
  const chartStart = dayStart(firstWeek).toISOString();
  const from = started > chartStart ? started : chartStart;
  const [known, learning, vocab] = await Promise.all([
    wordsByWeek(db, language, 'known', from),
    wordsByWeek(db, language, 'learning', from),
    getVocabCounts(db, language),
  ]);

  const { current, longest } = streaks(counts, today);
  return {
    since,
    today: counts.get(today) ?? 0,
    streak: current,
    longestStreak: longest,
    days: Array.from({ length: CHART_DAYS }, (_, i) => {
      const day = addDays(today, i - CHART_DAYS + 1);
      return { day, sentences: counts.get(day) ?? 0, tracked: day >= since };
    }),
    weeks: Array.from({ length: CHART_WEEKS }, (_, i) => {
      const week = addDays(firstWeek, 7 * i);
      return { week, known: known.get(week) ?? 0, learning: learning.get(week) ?? 0, tracked: week >= weekStart(since) };
    }),
    totals: { known: vocab.known, learning: vocab.learning, sentences: rows.reduce((n, r) => n + r.n, 0) },
  };
}
