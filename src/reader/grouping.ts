import type { Sentence } from '@/db/store';

/** Short sentences are shown together up to this many characters; a longer one is shown alone. */
export const GROUP_CHARS = 120;
export const GROUP_MAX = 4;

/**
 * How many sentences to show together starting at `sentences[start]`: always one, plus the
 * following ones while they are in the same section and the total stays short. Dialogue such
 * as "—¿Sí?" / "—No." then reads as an exchange instead of one scrap at a time. A group never
 * runs on into a sentence whose index is in `breaks`: a chapter heading stands apart from the
 * text under it.
 */
export function groupSize(sentences: Sentence[], start: number, breaks?: ReadonlySet<number>): number {
  const first = sentences[start];
  if (!first) return 0;
  let chars = first.text.length;
  let count = 1;
  while (count < GROUP_MAX) {
    const next = sentences[start + count];
    if (!next || next.sectionIdx !== first.sectionIdx || next.idx !== first.idx + count || breaks?.has(next.idx)) break;
    if (chars + 1 + next.text.length > GROUP_CHARS) break;
    chars += 1 + next.text.length;
    count++;
  }
  return count;
}

/**
 * Where the group before `sentences[at]` starts: the earliest start whose group ends exactly
 * where the current one begins, so that going back and then forward shows the same groups.
 */
export function previousGroupStart(sentences: Sentence[], at: number, breaks?: ReadonlySet<number>): number | null {
  if (at <= 0) return null;
  for (let start = Math.max(0, at - GROUP_MAX); start < at; start++) {
    if (start + groupSize(sentences, start, breaks) === at) return start;
  }
  return at - 1;
}
