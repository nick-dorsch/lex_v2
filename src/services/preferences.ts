import { useSyncExternalStore } from 'react';

import * as store from '@/db/store';

import { getDb } from './db';

/** A number chosen from a fixed list, kept in memory for rendering and saved in the store. */
function preference(key: string, choices: number[], fallback: number) {
  let value = fallback;
  const listeners = new Set<() => void>();
  const publish = (next: number) => {
    value = next;
    for (const listener of listeners) listener();
  };
  return {
    choices,
    fallback,
    async load() {
      const saved = await store.getSetting(await getDb(), key);
      // Number(null) is 0, which may well be one of the choices.
      if (saved != null && choices.includes(Number(saved))) publish(Number(saved));
    },
    async set(next: number) {
      publish(next);
      await store.setSetting(await getDb(), key, String(next));
    },
    use: () =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => value,
      ),
  };
}

/** The size of the reading text, as a multiple of the default. */
export const fontScale = preference('reader.fontScale', [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5], 1);
/** How many words not yet revised are added to revision each day. */
export const newPerDay = preference('review.newPerDay', [0, 5, 10, 20, 30, 50, 100], 20);

/** Reads saved preferences into memory. Until it has, the defaults apply. */
export async function loadPreferences(): Promise<void> {
  await Promise.all([fontScale.load(), newPerDay.load()]);
}
