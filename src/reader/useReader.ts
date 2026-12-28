import { fetch as streamingFetch } from 'expo/fetch';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { LANGUAGES, NATIVE_LANGUAGE } from '@/core/language';
import * as store from '@/db/store';
import { lookup, type DictionaryResult, type PhraseMatch } from '@/dictionary';
import { DEFAULT_HINT_MODEL, HintError, hintCacheKey, sentenceCacheKey, streamHint, streamTranslation } from '@/hints';
import type { HintOptions, HintRequest, HintResult, SentenceRequest } from '@/hints';
import { getDb } from '@/services/db';
import { getDictionary, getPhraseFinder } from '@/services/dictionary';
import { getAnthropicKey } from '@/services/secrets';
import { trackRead } from '@/stats/store';
import { tokenize, type Token } from '@/text';

import { GROUP_MAX, groupSize, previousGroupStart } from './grouping';
import { headingLength, sectionLabel } from './sectionLabel';


/** An answer from Claude, as it arrives. */
export interface Reply {
  text: string;
  loading: boolean;
  error: string | null;
}

export interface HintState extends Reply {
  /** undefined while the lookup is running; null if there is no entry or no dictionary. */
  dictionary: DictionaryResult | null | undefined;
  dictionaryInstalled: boolean;
}

/** A sentence the reader has asked to have translated; `text` is the reply. */
export interface SentenceState extends Reply {
  original: string;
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
  /** The expressions on screen. */
  idioms: PhraseMatch[];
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
  /** Fixed expressions found in it, by the indices of their words in `tokens`. */
  idioms: PhraseMatch[];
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
  return { start: sentences[0].idx, offset, sentences, section: sentences[0].sectionIdx, heading, tokens, idioms: [], blocks, chars: shift };
}

const wordsOf = (tokens: Token[]) => tokens.flatMap((t) => (t.normalized ? [t.normalized] : []));
/** What a group's vocabulary is tracked by: its words and its expressions. */
const keysOf = (group: Pick<ReaderGroup, 'tokens' | 'idioms'>) => [...wordsOf(group.tokens), ...group.idioms.map((m) => m.key)];

/** Finds the expressions in each group. They are looked for a sentence at a time: none runs on into the next. */
async function findIdioms(language: string, groups: ReaderGroup[]): Promise<void> {
  const finder = await getPhraseFinder(language);
  if (!finder) return;
  const parts = groups.flatMap((group) =>
    group.sentences.map((_, k) => {
      const at = group.tokens.findIndex((t) => t.sentence === k);
      return { group, at, tokens: group.tokens.filter((t) => t.sentence === k) };
    }),
  );
  const found = await finder.find(parts.map((p) => p.tokens)).catch(() => null);
  found?.forEach((matches, i) => {
    for (const m of matches) parts[i].group.idioms.push({ ...m, tokens: m.tokens.map((t) => t + parts[i].at) });
  });
}

/** What the reader has asked about: a word, or an expression that the word tapped is part of. */
export interface Subject {
  /** What its status is kept under. */
  key: string;
  title: string;
  /** For an expression, its words in the sentence: each can be asked about by itself. */
  parts?: { index: number; text: string }[];
}

interface Question {
  /** What the answer is stored under. */
  key: string;
  language: string;
  /** The word it is about, by which its hints are found again; empty for a sentence. */
  word: string;
  /** What to say when there is no API key. */
  noKey: string;
  signal: AbortSignal;
  stream: (opts: HintOptions) => Promise<HintResult>;
}

/** Gets an answer, stored or from Claude, reporting it as it arrives for as long as it is wanted. */
async function ask({ key, language, word, noKey, signal, stream }: Question, update: (change: Partial<Reply>) => void): Promise<void> {
  const report = (change: Partial<Reply>) => {
    if (!signal.aborted) update(change);
  };
  const db = await getDb();
  const cached = await store.getCachedHint(db, key);
  if (cached) return report({ text: cached, loading: false });

  const apiKey = await getAnthropicKey();
  if (signal.aborted) return;
  if (!apiKey) return report({ loading: false, error: noKey });
  try {
    let text = '';
    const result = await stream({ apiKey, fetch: streamingFetch, signal, onText: (delta) => report({ text: (text += delta) }) });
    if (result.complete) await store.putCachedHint(db, { key, language, word, model: DEFAULT_HINT_MODEL, text: result.text });
    report({ text: result.text, loading: false });
  } catch (e) {
    report({ loading: false, error: e instanceof HintError ? e.message : 'Could not get an answer from Claude.' });
  }
}

export function useReader(bookId: number) {
  const [state, setState] = useState<ReaderState | null>(null);
  const [missing, setMissing] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [hint, setHint] = useState<HintState | null>(null);
  /** Whether the selected word has its full card open, and not just the dictionary note. */
  const [expanded, setExpanded] = useState(false);
  const [subject, setSubject] = useState<Subject | null>(null);
  /** The sentence whose translation is open. */
  const [sentence, setSentence] = useState<SentenceState | null>(null);
  /** The selection's dictionary lookup, for the hint to build on. */
  const lookedUp = useRef<{
    index: number;
    idiom?: PhraseMatch;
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
    await findIdioms(book.language, groups);
    const current = groups.find((g) => g.offset === 0)!;
    await store.markSeen(db, book.language, keysOf(current));
    const [statuses, counts] = await Promise.all([
      store.getWordStatuses(db, book.language, groups.flatMap(keysOf)),
      store.getVocabCounts(db, book.language),
    ]);
    // A word not met yet is drawn as it will be once its sentence is read, so that a group
    // looks the same just before and just after it comes into focus.
    for (const g of groups) for (const key of keysOf(g)) if (!statuses.has(key)) statuses.set(key, 'seen');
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
      idioms: current.idioms,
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
    setSubject(null);
    setExpanded(false);
    setHint(null);
    setSentence(null);
  }, []);

  /** Moves to another sentence. Moving forward past a sentence means its unqueried words are known. */
  const goTo = useCallback(
    async (target: number, step: 1 | -1) => {
      const s = stateRef.current;
      if (!s || target < 0 || target >= s.book.sentenceCount || target === s.position) return false;
      deselect();
      const db = await getDb();
      if (target > s.position) await store.promoteSeenToKnown(db, s.book.language, keysOf(s));
      await store.setPosition(db, s.book.id, target);
      if (target > s.position) trackRead(db, s.book, s.position, target);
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

  /** Opens the full card for the selection and asks for its hint in context. */
  const expand = useCallback(async () => {
    const s = stateRef.current;
    const current = lookedUp.current;
    const token = current && s?.tokens[current.index];
    if (!s || !current || !token?.normalized || current.asked) return;
    current.asked = true;
    const { controller, idiom } = current;
    if (controller.signal.aborted) return;
    setExpanded(true);
    setHint((h) => h && { ...h, loading: true });

    const { dictionary } = await current.found;
    const sentence = s.shown[token.sentence];
    const request: HintRequest = {
      // An expression is given as it stands in the sentence: "echaba de menos".
      word: idiom ? idiom.tokens.map((i) => s.tokens[i].text).join(' ') : token.text,
      expression: idiom?.headword,
      sentence: sentence.text,
      previousSentence: s.window.find((w) => w.idx === sentence.idx - 1)?.text,
      nextSentence: s.window.find((w) => w.idx === sentence.idx + 1)?.text,
      bookTitle: s.book.title,
      bookAuthor: s.book.author,
      language: LANGUAGES[s.book.language] ?? { code: s.book.language, name: s.book.language },
      nativeLanguage: NATIVE_LANGUAGE,
      dictionaryGlosses: dictionary ? glosses(dictionary) : undefined,
    };
    await ask(
      {
        key: hintCacheKey(request, DEFAULT_HINT_MODEL),
        language: s.book.language,
        word: idiom?.key ?? token.normalized,
        noKey: 'Add your Anthropic API key in Settings to get hints in context.',
        signal: controller.signal,
        stream: (opts) => streamHint(request, opts),
      },
      (change) => setHint((h) => h && { ...h, ...change }),
    );
  }, []);

  /**
   * Opens the translation of the sentence that token `index` is in. Asking about a sentence says
   * nothing about which of its words are known, so no status changes.
   */
  const translate = useCallback(
    async (index: number) => {
      const s = stateRef.current;
      const k = s?.tokens[index]?.sentence;
      if (!s || k == null || !s.tokens.some((t) => t.isWord && t.sentence === k)) return;
      deselect();
      const controller = new AbortController();
      abort.current = controller;
      const { idx, sectionIdx, text } = s.shown[k];
      setSentence({ original: text, text: '', loading: true, error: null });

      // Two sentences back, as the subject was often last named there. Another chapter is no context.
      const between = (from: number, to: number) =>
        s.window
          .filter((w) => w.sectionIdx === sectionIdx && w.idx >= from && w.idx <= to)
          .map((w) => w.text)
          .join(' ');
      const request: SentenceRequest = {
        sentence: text,
        before: between(idx - 2, idx - 1),
        after: between(idx + 1, idx + 1),
        bookTitle: s.book.title,
        bookAuthor: s.book.author,
        language: LANGUAGES[s.book.language] ?? { code: s.book.language, name: s.book.language },
        nativeLanguage: NATIVE_LANGUAGE,
      };
      await ask(
        {
          key: sentenceCacheKey(request, DEFAULT_HINT_MODEL),
          language: s.book.language,
          word: '',
          noKey: 'Add your Anthropic API key in Settings to get translations.',
          signal: controller.signal,
          stream: (opts) => streamTranslation(request, opts),
        },
        (change) => setSentence((open) => open && { ...open, ...change }),
      );
    },
    [deselect],
  );

  /**
   * Tapping a word asks for help with it, which makes it a word being learned. Only the
   * dictionary is consulted: the hint in context waits until it is asked for with `expand`.
   *
   * A word of an expression still to be learned stands for the expression: that is what is
   * asked about, and its full card opens at once. `alone` asks about the word itself.
   */
  const select = useCallback(
    async (index: number, alone = false) => {
      const s = stateRef.current;
      const token = s?.tokens[index];
      if (!s || !token?.normalized) return;
      const idiom = alone ? undefined : s.idioms.find((m) => m.tokens.includes(index) && s.statuses.get(m.key) !== 'known');
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;

      const key = idiom?.key ?? token.normalized;
      setSelected(index);
      setSubject(
        idiom
          ? { key, title: idiom.headword, parts: idiom.tokens.map((i) => ({ index: i, text: s.tokens[i].text })) }
          : { key, title: token.text },
      );
      setExpanded(false);
      setHint({ dictionary: undefined, dictionaryInstalled: true, text: '', loading: false, error: null });
      if (s.statuses.get(key) !== 'learning') setStatus(key, 'learning');
      if (idiom) getDb().then((db) => store.noteExpression(db, s.book.language, key, s.book.id, s.shown[token.sentence].idx));

      const found = (async () => {
        const dictionaryDb = await getDictionary(s.book.language).catch(() => null);
        const dictionary = dictionaryDb ? await lookup(dictionaryDb, idiom?.headword ?? token.text).catch(() => null) : null;
        return { dictionary, installed: dictionaryDb != null };
      })();
      lookedUp.current = { index, idiom, controller, found };
      if (idiom || alone) expand();
      const { dictionary, installed } = await found;
      if (controller.signal.aborted) return;
      setHint((h) => h && { ...h, dictionary, dictionaryInstalled: installed });
    },
    [setStatus, expand],
  );

  return useMemo(
    () => ({
      state,
      missing,
      selected,
      subject,
      hint,
      expanded,
      sentence,
      select,
      expand,
      translate,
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
        if (subject) await setStatus(subject.key, status);
        deselect();
      },
    }),
    [state, missing, selected, subject, hint, expanded, sentence, select, expand, translate, deselect, goTo, setStatus, show],
  );
}

/** What the word card shows from the dictionary, so the hint can avoid repeating it. */
function glosses(result: DictionaryResult): string[] {
  const forms = result.formOf.map((f) => `form of ${f.lemma}: ${f.descriptions.join('; ')}`);
  const entries = [...result.entries, ...result.formOf.flatMap((f) => f.entries)];
  const senses = entries.flatMap((e) => e.senses.slice(0, 6).map((s) => `${e.headword} (${e.pos}): ${s.gloss}`));
  return [...forms, ...senses].slice(0, 14);
}
