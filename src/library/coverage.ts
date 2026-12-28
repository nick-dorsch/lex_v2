import type { SqlDriver } from '@/db/driver';

/**
 * How much of each book the reader already knows, by book id: the share (0 to 1) of its running
 * words, so a word that occurs fifty times counts fifty times. Only words marked known count;
 * those being learned, merely seen or never met do not.
 *
 * Books whose words have not been counted yet (see indexBooks) are left out.
 */
export async function getCoverage(db: SqlDriver): Promise<Map<number, number>> {
  // Expressions are also recorded in book_words once tapped. Their words are already counted
  // singly, and only their keys contain a space.
  const rows = await db.all<{ bookId: number; coverage: number }>(
    `SELECT bw.book_id AS bookId, SUM(CASE WHEN w.status = 'known' THEN bw.count ELSE 0 END) * 1.0 / SUM(bw.count) AS coverage
     FROM book_words bw
     JOIN books b ON b.id = bw.book_id AND b.words_indexed = 1
     LEFT JOIN words w ON w.language = bw.language AND w.word = bw.word
     WHERE instr(bw.word, ' ') = 0
     GROUP BY bw.book_id`,
  );
  return new Map(rows.map((r) => [r.bookId, r.coverage]));
}

/** Rounded down, so that 100% means every word. */
export const coverageLabel = (coverage: number) => `${Math.floor(coverage * 100)}% known`;
