/**
 * Days as the reader lives them: "2026-12-29" on the device's own clock and in its own
 * timezone. They sort as text. All arithmetic goes through the calendar, never through
 * 24-hour steps, which are wrong on the days the clocks change.
 */
export type Day = string;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export const localDay = (at: Date): Day => `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

/** The moment a day begins on this device. */
export function dayStart(day: Day): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(day: Day, n: number): Day {
  const [y, m, d] = day.split('-').map(Number);
  // Noon, so that a clock change at midnight cannot land on the wrong day.
  return localDay(new Date(y, m - 1, d + n, 12));
}

/** The Monday of the day's week. */
export const weekStart = (day: Day): Day => addDays(day, -((dayStart(day).getDay() + 6) % 7));

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const weekday = (day: Day): string => WEEKDAYS[dayStart(day).getDay()];
/** "29 Dec" */
export const shortDate = (day: Day): string => `${dayStart(day).getDate()} ${MONTHS[dayStart(day).getMonth()]}`;
