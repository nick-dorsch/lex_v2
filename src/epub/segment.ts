import type { LanguageConfig } from '../core/language';
import { splitSentences } from '../text/sentences';
import type { ParsedEpub } from './parse';

export interface SegmentedBook {
  sections: {
    title: string | null;
    sentences: { text: string; paragraphStart: boolean }[];
  }[];
}

export function segmentBook(parsed: ParsedEpub, lang: LanguageConfig): SegmentedBook {
  const sections = parsed.sections.map(({ title, paragraphs }) => ({
    title,
    sentences: paragraphs.flatMap((paragraph) =>
      splitSentences(paragraph, lang).map((text, index) => ({ text, paragraphStart: index === 0 })),
    ),
  }));
  return { sections: sections.filter((section) => section.sentences.length > 0) };
}
