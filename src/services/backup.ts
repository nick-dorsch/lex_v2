import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { MergeResult } from '@/backup/merge';
import {
  backupPlace,
  findBackup,
  getBackupState,
  restoreBackup,
  runBackup,
  type BackupMode,
  type BackupOutcome,
  type BackupPlace,
  type BackupState,
  type FoundBackup,
} from '@/backup/run';

import { getDb } from './db';
import { loadPreferences } from './preferences';
import { loadSource } from './sources';

export type BackupStatus = BackupState & { connected: boolean };

let status: BackupStatus | null = null;
const listeners = new Set<() => void>();

async function getPlace(): Promise<BackupPlace | null> {
  const configured = await loadSource();
  return configured && backupPlace(configured.source, configured.config);
}

async function refreshStatus(): Promise<void> {
  const place = await getPlace();
  status = { ...(await getBackupState(await getDb(), place?.location ?? null)), connected: place != null };
  for (const listener of listeners) listener();
}

/** How backups stand; null until it has been read. */
export function useBackupStatus(): BackupStatus | null {
  useEffect(() => {
    refreshStatus().catch(() => {});
  }, []);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => status,
  );
}

let last: Promise<unknown> = Promise.resolve();

/** One at a time: a backup taken halfway through a restore would hold half of it. */
function inTurn<T>(task: (place: BackupPlace) => Promise<T>): Promise<T> {
  const run = last.then(async () => {
    const place = await getPlace();
    if (!place) throw new Error('Connect your book storage first.');
    try {
      return await task(place);
    } finally {
      await refreshStatus().catch(() => {});
    }
  });
  last = run.catch(() => {});
  return run;
}

export const backUp = (mode: BackupMode): Promise<BackupOutcome> => inTurn(async (place) => runBackup(await getDb(), place, mode));

/** The backup there is to restore, or null. */
export const lookForBackup = (): Promise<FoundBackup | null> => inTurn(findBackup);

export const restore = (found: FoundBackup): Promise<MergeResult> =>
  inTurn(async (place) => {
    const result = await restoreBackup(await getDb(), place, found);
    await loadPreferences();
    return result;
  });

/**
 * Backs up whenever the app is left, if there is anything new and the last time is not
 * recent. Android goes on running the app for long enough; if it does not, the next time the
 * app is left tries again. Nothing here may wait on a timer, as those stop in the background.
 */
export function startAutoBackup(): () => void {
  const subscription = AppState.addEventListener('change', (state) => {
    // A failure is kept in the status, which the settings show. No storage is not a failure.
    if (state === 'background') backUp('auto').catch(() => {});
  });
  return () => subscription.remove();
}
