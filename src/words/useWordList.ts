import { useCallback, useEffect, useRef, useState } from 'react';

import { LEARNING_LANGUAGE } from '@/core/language';
import type { VocabCounts, WordStatus } from '@/db/store';
import { lookup } from '@/dictionary';
import { indexBooks } from '@/review/store';
import { getDb } from '@/services/db';
import { getDictionary } from '@/services/dictionary';

import { briefGloss } from './gloss';
import { changeStatus, countWords, listWords, type WordCursor, type WordFilter, type WordRow } from './store';

/**
 * The tracked words matching a filter, loaded a page at a time. The previous list stays up
 * until the first page of the new one is ready. `rows` is null before anything has loaded.
 */
export function useWordList({ search, status, bookId, expressions, sort }: WordFilter) {
  const [rows, setRows] = useState<WordRow[] | null>(null);
  const [counts, setCounts] = useState<VocabCounts | null>(null);
  const [failed, setFailed] = useState(false);
  /** The list on show: replaced when the filter changes, so that late answers for an older one are dropped. */
  const list = useRef<{ filter: WordFilter; next: WordCursor | null; busy: boolean }>(null);

  useEffect(() => {
    const filter = { search, status, bookId, expressions, sort };
    const mine = { filter, next: null as WordCursor | null, busy: true };
    list.current = mine;
    (async () => {
      const db = await getDb();
      // Books imported before their words were counted.
      if (bookId != null) await indexBooks(db);
      if (list.current !== mine) return;
      const [page, matching] = await Promise.all([listWords(db, LEARNING_LANGUAGE, filter), countWords(db, LEARNING_LANGUAGE, filter)]);
      if (list.current !== mine) return;
      mine.next = page.next;
      mine.busy = false;
      setRows(page.rows);
      setCounts(matching);
      setFailed(false);
    })().catch(() => list.current === mine && setFailed(true));
    return () => {
      list.current = null;
    };
  }, [search, status, bookId, expressions, sort]);

  const loadMore = useCallback(async () => {
    const mine = list.current;
    if (!mine?.next || mine.busy) return;
    mine.busy = true;
    try {
      const page = await listWords(await getDb(), LEARNING_LANGUAGE, mine.filter, mine.next);
      if (list.current !== mine) return;
      mine.next = page.next;
      setRows((shown) => {
        const have = new Set(shown?.map((r) => r.word));
        return [...(shown ?? []), ...page.rows.filter((r) => !have.has(r.word))];
      });
    } catch {
      // Scrolling on asks again.
    } finally {
      mine.busy = false;
    }
  }, []);

  /** The word stays where it is in the list, even if it no longer belongs there, so that a slip can be put right. */
  const setStatus = useCallback(async (word: string, to: WordStatus) => {
    const db = await getDb();
    await changeStatus(db, LEARNING_LANGUAGE, word, to);
    setRows((shown) => shown?.map((r) => (r.word === word ? { ...r, status: to } : r)) ?? null);
    const mine = list.current;
    if (!mine) return;
    const matching = await countWords(db, LEARNING_LANGUAGE, mine.filter);
    if (list.current === mine) setCounts(matching);
  }, []);

  return { rows, counts, failed, loadMore, setStatus };
}

/** Meanings already looked up, for as long as the screen is open. */
export type Glosses = Map<string, string | null>;

/** Rows that are only scrolled past are gone before this, and are never looked up. */
const SETTLE_MS = 120;

/** The word's brief meaning, or null if there is none, it is not known yet, or no dictionary is installed. */
export function useGloss(word: string, glosses: Glosses): string | null {
  const [gloss, setGloss] = useState(() => glosses.get(word) ?? null);
  useEffect(() => {
    if (glosses.has(word)) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const dictionary = await getDictionary(LEARNING_LANGUAGE);
        if (!dictionary || !live) return;
        const found = briefGloss(await lookup(dictionary, word));
        glosses.set(word, found);
        if (live) setGloss(found);
      } catch {
        // The list is still useful without it.
      }
    }, SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [word, glosses]);
  return gloss;
}
