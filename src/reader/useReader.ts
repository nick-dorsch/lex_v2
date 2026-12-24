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

import { sectionLabel } from './sectionLabel';

/** Neighbouring sentences loaded either side of the one being read, as context for hints. */
const CONTEXT = 1;

export interface HintState {
  /** undefined while the lookup is running; null if there is no entry or no dictionary. */
  dictionary: DictionaryResult | null | undefined;
  dictionaryInstalled: boolean;
  text: string;
  loading: boolean;
  error: string | null;
}

/** What reading the last sentence added to the vocabulary, shown briefly after swiping on. */
export interface Gain {
  /** Changes on every swipe forward, so equal gains in a row still animate. */
  id: number;
  known: number;
  learning: number;
}

export interface ReaderState {
  book: store.Book;
  sections: store.Section[];
  /** A name for every section, by index. */
  labels: string[];
  position: number;
  section: store.Section;
  previous: store.Sentence[];
  current: store.Sentence;
  next: store.Sentence[];
  tokens: Token[];
  statuses: Map<string, store.WordStatus>;
  counts: store.VocabCounts;
}

const wordsOf = (tokens: Token[]) => tokens.flatMap((t) => (t.normalized ? [t.normalized] : []));

export function useReader(bookId: number) {
  const [state, setState] = useState<ReaderState | null>(null);
  const [missing, setMissing] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [hint, setHint] = useState<HintState | null>(null);
  const [gain, setGain] = useState<Gain | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** Word statuses as they were when the current sentence appeared. */
  const entered = useRef(new Map<string, store.WordStatus>());
  const stateRef = useRef<ReaderState | null>(null);
  stateRef.current = state;

  const show = useCallback(async (book: store.Book, sections: store.Section[], labels: string[], position: number) => {
    const db = await getDb();
    const sentences = await store.getSentences(db, book.id, position - CONTEXT, position + CONTEXT + 1);
    const current = sentences.find((s) => s.idx === position);
    if (!current) return setMissing(true);
    const tokens = tokenize(current.text);
    const words = wordsOf(tokens);
    await store.markSeen(db, book.language, words);
    const [statuses, counts] = await Promise.all([
      store.getWordStatuses(db, book.language, words),
      store.getVocabCounts(db, book.language),
    ]);
    entered.current = new Map(statuses);
    setState({
      book,
      sections,
      labels,
      position,
      section: sections[current.sectionIdx],
      previous: sentences.filter((s) => s.idx < position),
      current,
      next: sentences.filter((s) => s.idx > position),
      tokens,
      statuses,
      counts,
    });
  }, []);

  useEffect(() => {
    (async () => {
      const db = await getDb();
      const book = await store.getBook(db, bookId);
      if (!book) return setMissing(true);
      const [sections, openings] = await Promise.all([store.getSections(db, bookId), store.getSectionOpenings(db, bookId)]);
      const labels = sections.map((s) => sectionLabel(s, openings.get(s.idx)));
      await show(book, sections, labels, Math.min(book.position, book.sentenceCount - 1));
    })();
    return () => abort.current?.abort();
  }, [bookId, show]);

  const deselect = useCallback(() => {
    abort.current?.abort();
    setSelected(null);
    setHint(null);
  }, []);

  /** Moves to another sentence. Moving forward past a sentence means its unqueried words are known. */
  const goTo = useCallback(
    async (target: number) => {
      const s = stateRef.current;
      if (!s || target < 0 || target >= s.book.sentenceCount || target === s.position) return false;
      deselect();
      const db = await getDb();
      if (target > s.position) {
        let known = 0;
        let learning = 0;
        for (const [word, status] of s.statuses) {
          const before = entered.current.get(word);
          // Still-'seen' words are about to become known; the rest were set by hand on this sentence.
          if (status === 'seen' || (status === 'known' && before !== 'known')) known++;
          else if (status === 'learning' && before !== 'learning') learning++;
        }
        await store.promoteSeenToKnown(db, s.book.language, wordsOf(s.tokens));
        setGain((g) => ({ id: (g?.id ?? 0) + 1, known, learning }));
      }
      await store.setPosition(db, s.book.id, target);
      await show(s.book, s.sections, s.labels, target);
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

  /** Tapping a word asks for help with it, which makes it a word being learned. */
  const select = useCallback(
    async (index: number) => {
      const s = stateRef.current;
      const token = s?.tokens[index];
      if (!s || !token?.normalized) return;
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      const live = () => !controller.signal.aborted;

      setSelected(index);
      setHint({ dictionary: undefined, dictionaryInstalled: true, text: '', loading: true, error: null });
      if (s.statuses.get(token.normalized) !== 'learning') setStatus(token.normalized, 'learning');

      const dictionaryDb = await getDictionary(s.book.language).catch(() => null);
      const dictionary = dictionaryDb ? await lookup(dictionaryDb, token.text).catch(() => null) : null;
      if (!live()) return;
      setHint((h) => h && { ...h, dictionary, dictionaryInstalled: dictionaryDb != null });

      const request: HintRequest = {
        word: token.text,
        sentence: s.current.text,
        previousSentence: s.previous.at(-1)?.text,
        nextSentence: s.next[0]?.text,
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
    },
    [setStatus],
  );

  const selectedToken = state && selected != null ? state.tokens[selected] : null;

  return useMemo(
    () => ({
      state,
      missing,
      selected,
      selectedToken,
      hint,
      gain,
      select,
      deselect,
      next: () => goTo((stateRef.current?.position ?? 0) + 1),
      previous: () => goTo((stateRef.current?.position ?? 0) - 1),
      /** Jumps without marking anything known: skipping is not reading. */
      jumpToSection: async (sectionIdx: number) => {
        const s = stateRef.current;
        const section = s?.sections[sectionIdx];
        if (!s || !section) return;
        deselect();
        await store.setPosition(await getDb(), s.book.id, section.firstSentence);
        await show(s.book, s.sections, s.labels, section.firstSentence);
      },
      markSelected: async (status: store.WordStatus) => {
        if (selectedToken?.normalized) await setStatus(selectedToken.normalized, status);
        deselect();
      },
    }),
    [state, missing, selected, selectedToken, hint, gain, select, deselect, goTo, setStatus, show],
  );
}

/** What the word card shows from the dictionary, so the hint can avoid repeating it. */
function glosses(result: DictionaryResult): string[] {
  const forms = result.formOf.map((f) => `form of ${f.lemma}: ${f.descriptions.join('; ')}`);
  const entries = [...result.entries, ...result.formOf.flatMap((f) => f.entries)];
  const senses = entries.flatMap((e) => e.senses.slice(0, 6).map((s) => `${e.headword} (${e.pos}): ${s.gloss}`));
  return [...forms, ...senses].slice(0, 14);
}
