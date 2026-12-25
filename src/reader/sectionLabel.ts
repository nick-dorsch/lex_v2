import type { Section } from '@/db/store';

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const same = (a: string, b: string) => squash(a).toLowerCase() === squash(b).toLowerCase();

/**
 * How many of a section's opening sentences are its heading, set in the text itself: those
 * that spell out the section's title. None if the section has no title or opens some other way.
 */
export function headingLength(section: Pick<Section, 'title'>, opening: string[] = []): number {
  const title = section.title?.trim();
  if (!title || opening.length === 0) return 0;
  if (same(opening[0], title)) return 1;
  if (opening.length > 1 && same(`${opening[0]} ${opening[1]}`, title)) return 2;
  return 0;
}

/** A chapter name: the book's own heading, else its short opening lines ("Esgrima con papá"). */
export function sectionLabel(section: Pick<Section, 'idx' | 'title'>, opening: string[] = []): string {
  if (section.title?.trim()) return section.title.trim();
  const [first, second] = opening.map(squash);
  if (first && first.length <= 40) return second && second.length <= 30 ? `${first} ${second}` : first;
  return `Section ${section.idx + 1}`;
}
