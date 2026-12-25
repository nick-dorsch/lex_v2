import { fetch as streamingFetch } from 'expo/fetch';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { LANGUAGES, NATIVE_LANGUAGE } from '@/core/language';
import * as store from '@/db/store';
import { lookup, type DictionaryResult } from '@/dictionary';
import { DEFAULT_HINT_MODEL, HintError, hintCacheKey, streamHint, type HintRequest } from '@/hints';
import { getDb } from '@/services/db';
import { getDictionary } from '@/services/dictionary';
import { getAnthropicKey } from '@/services/secrets';
import { tokenize, type Token } from '@/text';

import { GROUP_MAX, groupSize, previousGroupStart } from './grouping';
import { headingLength, sectionLabel } from './sectionLabel';


export interface HintState {
  /** undefined while the lookup is running; null if there is no entry or no dictionary. */
  dictionary: DictionaryResult | null | undefined;
  dictionaryInstalled: boolean;
  text: string;
  loading: boolean;
  error: string | null;
}

export interface ReaderState {
  book: store.Book;
  sections: store.Section[];
  /** A name for every section, by index. */
  labels: string[];
  /** Where each section's opening (its heading, else its first sentence) ends: the index of the sentence after it. */
  headingEnds: ReadonlySet<number>;
  position: number;
  section: store.Section;
  /** Sentences loaded around the position: enough to group, go back, and give hints context. */
  window: store.Sentence[];
  /** The sentences on screen: one, or a few short ones together. */
  shown: store.Sentence[];
  /** Every token on screen, in order. Offsets run on across sentences, a space apart. */
  tokens: ReaderToken[];
  /**
   * What is on the page, in reading order: the group being read (offset 0) and the groups
   * either side of it, which sit dimmed above and below and grow into focus when swiped to.
   */
  groups: ReaderGroup[];
  /**
   * A counter that moves by one with each swipe, so the page can animate from one group to its
   * neighbour. A jump changes it by more than one: nothing on the page is a neighbour any more.
   */
  slot: number;
  statuses: Map<string, store.WordStatus>;
  counts: store.VocabCounts;
}

export type ReaderToken = Token & { /** Index into the group's sentences. */ sentence: number };

export interface ReaderGroup {
  /** Index of the group's first sentence in the book: stable while the group is on the page. */
  start: number;
  /** Groups from the one being read: negative before it, positive after. */
  offset: number;
  sentences: store.Sentence[];
  /** The section it belongs to. A group never spans two. */
  section: number;
  /** Whether this opens a section: usually the chapter's heading. It stands alone, in bold. */
  heading: boolean;
  tokens: ReaderToken[];
  /** The tokens split into paragraphs, each with the index of its first token in `tokens`. */
  blocks: { offset: number; tokens: ReaderToken[] }[];
  chars: number;
}

/**
 * How many groups are laid out either side of the one being read: enough to fill the page
 * above and below, and one more that is out of sight until a swipe brings it in.
 */
export const NEIGHBOURS = 5;
/** Sentences loaded either side: enough to form the neighbouring groups. */
const REACH = (NEIGHBOURS + 1) * GROUP_MAX;
/** Added to the slot on a jump, to put it out of reach of everything on the page. */
const JUMP = 10;

function buildGroup(sentences: store.Sentence[], offset: number, heading: boolean): ReaderGroup {
  const tokens: ReaderToken[] = [];
  const blocks: ReaderGroup['blocks'] = [];
  let shift = 0;
  sentences.forEach((sentence, k) => {
    if (k === 0 || sentence.paragraphStart) blocks.push({ offset: tokens.length, tokens: [] });
    for (const t of tokenize(sentence.text)) {
      const token = { ...t, start: t.start + shift, end: t.end + shift, sentence: k };
      tokens.push(token);
      blocks[blocks.length - 1].tokens.push(token);
    }
    shift += sentence.text.length + 1;
  });
  return { start: sentences[0].idx, offset, sentences, section: sentences[0].sectionIdx, heading, tokens, blocks, chars: shift };
}

const wordsOf = (tokens: Token[]) => tokens.flatMap((t) => (t.normalized ? [t.normalized] : []));

export function useReader(bookId: number) {
  const [state, setState] = useState<ReaderState | null>(null);
  const [missing, setMissing] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [hint, setHint] = useState<HintState | null>(null);
  /** Whether the selected word has its full card open, and not just the dictionary note. */
  const [expanded, setExpanded] = useState(false);
  /** The selected word's dictionary lookup, for the hint to build on. */
  const lookedUp = useRef<{
    index: number;
    controller: AbortController;
    found: Promise<{ dictionary: DictionaryResult | null; installed: boolean }>;
    asked?: boolean;
  } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const stateRef = useRef<ReaderState | null>(null);
  stateRef.current = state;

  const show = useCallback(async (of: Pick<ReaderState, 'book' | 'sections' | 'labels' | 'headingEnds'>, position: number, slot: number) => {
    const { book, sections, labels, headingEnds } = of;
    const db = await getDb();
    const window = await store.getSentences(db, book.id, position - REACH, position + REACH + 1);
    const at = window.findIndex((s) => s.idx === position);
    if (at < 0) return setMissing(true);
    const groupAt = (start: number, offset: number) => {
      const sentences = window.slice(start, start + groupSize(window, start, headingEnds));
      const section = sections[sentences[0].sectionIdx];
      const heading = sentences[0].idx === section.firstSentence && headingEnds.has(sentences[0].idx + sentences.length);
      return buildGroup(sentences, offset, heading);
    };
    const groups = [groupAt(at, 0)];
    for (let offset = 1, start = at; offset <= NEIGHBOURS; offset++) {
      start += groupSize(window, start, headingEnds);
      if (start >= window.length) break;
      groups.push(groupAt(start, offset));
    }
    for (let offset = -1, start = at; offset >= -NEIGHBOURS; offset--) {
      const before = previousGroupStart(window, start, headingEnds);
      if (before == null) break;
      start = before;
      groups.unshift(groupAt(start, offset));
    }
    const current = groups.find((g) => g.offset === 0)!;
    await store.markSeen(db, book.language, wordsOf(current.tokens));
    const [statuses, counts] = await Promise.all([
      store.getWordStatuses(db, book.language, groups.flatMap((g) => wordsOf(g.tokens))),
      store.getVocabCounts(db, book.language),
    ]);
    // A word not met yet is drawn as it will be once its sentence is read, so that a group
    // looks the same just before and just after it comes into focus.
    for (const g of groups) for (const word of wordsOf(g.tokens)) if (!statuses.has(word)) statuses.set(word, 'seen');
    setState({
      book,
      sections,
      labels,
      headingEnds,
      position,
      section: sections[window[at].sectionIdx],
      window,
      shown: current.sentences,
      tokens: current.tokens,
      groups,
      statuses,
      counts,
      slot,
    });
  }, []);

  useEffect(() => {
    (async () => {
      const db = await getDb();
      const book = await store.getBook(db, bookId);
      if (!book) return setMissing(true);
      const [sections, openings] = await Promise.all([store.getSections(db, bookId), store.getSectionOpenings(db, bookId)]);
      const labels = sections.map((s) => sectionLabel(s, openings.get(s.idx)));
      const headingEnds = new Set<number>();
      for (const s of sections) {
        // A section with no heading of its own still opens with its first sentence set apart.
        headingEnds.add(s.firstSentence + (headingLength(s, openings.get(s.idx)) || 1));
      }
      await show({ book, sections, labels, headingEnds }, Math.min(book.position, book.sentenceCount - 1), 0);
    })();
    return () => abort.current?.abort();
  }, [bookId, show]);

  const deselect = useCallback(() => {
    abort.current?.abort();
    lookedUp.current = null;
    setSelected(null);
    setExpanded(false);
    setHint(null);
  }, []);

  /** Moves to another sentence. Moving forward past a sentence means its unqueried words are known. */
  const goTo = useCallback(
    async (target: number, step: 1 | -1) => {
      const s = stateRef.current;
      if (!s || target < 0 || target >= s.book.sentenceCount || target === s.position) return false;
      deselect();
      const db = await getDb();
      if (target > s.position) await store.promoteSeenToKnown(db, s.book.language, wordsOf(s.tokens));
      await store.setPosition(db, s.book.id, target);
      await show(s, target, s.slot + step);
      return true;
    },
    [deselect, show],
  );

  const setStatus = useCallback(async (word: string, status: store.WordStatus) => {
    const s = stateRef.current;
    if (!s) return;
    const db = await getDb();
    await store.setWordStatus(db, s.book.language, word, status);
    const counts = await store.getVocabCounts(db, s.book.language);
    setState((prev) => prev && { ...prev, counts, statuses: new Map(prev.statuses).set(word, status) });
  }, []);

  /**
   * Tapping a word asks for help with it, which makes it a word being learned. Only the
   * dictionary is consulted: the hint in context waits until it is asked for with `expand`.
   */
  const select = useCallback(
    async (index: number) => {
      const s = stateRef.current;
      const token = s?.tokens[index];
      if (!s || !token?.normalized) return;
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;

      setSelected(index);
      setExpanded(false);
      setHint({ dictionary: undefined, dictionaryInstalled: true, text: '', loading: false, error: null });
      if (s.statuses.get(token.normalized) !== 'learning') setStatus(token.normalized, 'learning');

      const found = (async () => {
        const dictionaryDb = await getDictionary(s.book.language).catch(() => null);
        const dictionary = dictionaryDb ? await lookup(dictionaryDb, token.text).catch(() => null) : null;
        return { dictionary, installed: dictionaryDb != null };
      })();
      lookedUp.current = { index, controller, found };
      const { dictionary, installed } = await found;
      if (controller.signal.aborted) return;
      setHint((h) => h && { ...h, dictionary, dictionaryInstalled: installed });
    },
    [setStatus],
  );

  /** Opens the full card for the selected word and asks for its hint in context. */
  const expand = useCallback(async () => {
    const s = stateRef.current;
    const current = lookedUp.current;
    const token = current && s?.tokens[current.index];
    if (!s || !current || !token?.normalized || current.asked) return;
    current.asked = true;
    const { controller } = current;
    const live = () => !controller.signal.aborted;
    if (!live()) return;
    setExpanded(true);
    setHint((h) => h && { ...h, loading: true });

    const { dictionary } = await current.found;
    const sentence = s.shown[token.sentence];
    const request: HintRequest = {
      word: token.text,
      sentence: sentence.text,
      previousSentence: s.window.find((w) => w.idx === sentence.idx - 1)?.text,
      nextSentence: s.window.find((w) => w.idx === sentence.idx + 1)?.text,
      bookTitle: s.book.title,
      bookAuthor: s.book.author,
      language: LANGUAGES[s.book.language] ?? { code: s.book.language, name: s.book.language },
      nativeLanguage: NATIVE_LANGUAGE,
      dictionaryGlosses: dictionary ? glosses(dictionary) : undefined,
    };
    const db = await getDb();
    const key = hintCacheKey(request, DEFAULT_HINT_MODEL);
    const cached = await store.getCachedHint(db, key);
    if (!live()) return;
    if (cached) return setHint((h) => h && { ...h, text: cached, loading: false });

    const apiKey = await getAnthropicKey();
    if (!live()) return;
    if (!apiKey) {
      return setHint((h) => h && { ...h, loading: false, error: 'Add your Anthropic API key in Settings to get hints in context.' });
    }
    try {
      const result = await streamHint(request, {
        apiKey,
        fetch: streamingFetch,
        signal: controller.signal,
        onText: (delta) => live() && setHint((h) => h && { ...h, text: h.text + delta }),
      });
      if (result.complete) {
        await store.putCachedHint(db, { key, language: s.book.language, word: token.normalized, model: DEFAULT_HINT_MODEL, text: result.text });
      }
      if (live()) setHint((h) => h && { ...h, text: result.text, loading: false });
    } catch (e) {
      if (!live() || (e instanceof HintError && e.code === 'aborted')) return;
      const message = e instanceof HintError ? e.message : 'Could not get a hint.';
      setHint((h) => h && { ...h, loading: false, error: message });
    }
  }, []);

  const selectedToken = state && selected != null ? state.tokens[selected] : null;

  return useMemo(
    () => ({
      state,
      missing,
      selected,
      selectedToken,
      hint,
      expanded,
      select,
      expand,
      deselect,
      canNext: state != null && state.position + state.shown.length < state.book.sentenceCount,
      canPrevious: state != null && state.position > 0,
      next: () => {
        const s = stateRef.current;
        return s ? goTo(s.position + s.shown.length, 1) : Promise.resolve(false);
      },
      previous: () => {
        const s = stateRef.current;
        if (!s) return Promise.resolve(false);
        const start = previousGroupStart(s.window, s.window.findIndex((w) => w.idx === s.position), s.headingEnds);
        return start == null ? Promise.resolve(false) : goTo(s.window[start].idx, -1);
      },
      /** Jumps without marking anything known: skipping is not reading. */
      jumpToSection: async (sectionIdx: number) => {
        const s = stateRef.current;
        const section = s?.sections[sectionIdx];
        if (!s || !section) return;
        deselect();
        await store.setPosition(await getDb(), s.book.id, section.firstSentence);
        await show(s, section.firstSentence, s.slot + JUMP);
      },
      markSelected: async (status: store.WordStatus) => {
        if (selectedToken?.normalized) await setStatus(selectedToken.normalized, status);
        deselect();
      },
    }),
    [state, missing, selected, selectedToken, hint, expanded, select, expand, deselect, goTo, setStatus, show],
  );
}

/** What the word card shows from the dictionary, so the hint can avoid repeating it. */
function glosses(result: DictionaryResult): string[] {
  const forms = result.formOf.map((f) => `form of ${f.lemma}: ${f.descriptions.join('; ')}`);
  const entries = [...result.entries, ...result.formOf.flatMap((f) => f.entries)];
  const senses = entries.flatMap((e) => e.senses.slice(0, 6).map((s) => `${e.headword} (${e.pos}): ${s.gloss}`));
  return [...forms, ...senses].slice(0, 14);
}
