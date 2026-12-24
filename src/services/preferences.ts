import { useSyncExternalStore } from 'react';

import * as store from '@/db/store';

import { getDb } from './db';

/** Sizes the reading text can be set to, as multiples of the default. */
export const FONT_SCALES = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5];
export const DEFAULT_FONT_SCALE = 1;

const FONT_SCALE_KEY = 'reader.fontScale';

let fontScale = DEFAULT_FONT_SCALE;
const listeners = new Set<() => void>();

function publish(value: number) {
  fontScale = value;
  for (const listener of listeners) listener();
}

/** Reads saved preferences into memory. Until it has, the defaults apply. */
export async function loadPreferences(): Promise<void> {
  const saved = Number(await store.getSetting(await getDb(), FONT_SCALE_KEY));
  if (FONT_SCALES.includes(saved)) publish(saved);
}

export async function setFontScale(value: number): Promise<void> {
  publish(value);
  await store.setSetting(await getDb(), FONT_SCALE_KEY, String(value));
}

/** The size of the reading text, as a multiple of the default. */
export function useFontScale(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => fontScale,
  );
}
