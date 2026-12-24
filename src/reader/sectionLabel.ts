import type { Section } from '@/db/store';

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** A chapter name: the book's own heading, else its short opening lines ("Esgrima con papá"). */
export function sectionLabel(section: Pick<Section, 'idx' | 'title'>, opening: string[] = []): string {
  if (section.title?.trim()) return section.title.trim();
  const [first, second] = opening.map(squash);
  if (first && first.length <= 40) return second && second.length <= 30 ? `${first} ${second}` : first;
  return `Section ${section.idx + 1}`;
}
