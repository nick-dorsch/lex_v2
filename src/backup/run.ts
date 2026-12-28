import type { SqlDriver } from '@/db/driver';
import { getSetting, setSetting } from '@/db/store';
import type { FileStore } from '@/sources';

import { mergeSnapshot, type MergeResult } from './merge';
import { BackupError, decodeSnapshot, encodeSnapshot, fingerprint, readSnapshot, type Snapshot } from './snapshot';

const STATE_KEY = 'backup.state';
/** Automatic backups are at least this far apart. */
export const MIN_INTERVAL_MS = 30 * 60_000;
/** The previous backup is replaced once it is this old, so there is always one from another day. */
export const PREVIOUS_AGE_MS = 24 * 60 * 60_000;

export interface BackupPlace {
  store: FileStore;
  /** Identifies the storage: what is known about one says nothing about another. */
  location: string;
  latest: string;
  previous: string;
}

/** Backups live in the user's book storage: <folder>/lex/backup/progress.json.gz, next to the dictionaries. */
export function backupPlace(store: FileStore, config: { endpoint: string; bucket: string; prefix?: string }): BackupPlace {
  const folder = `${(config.prefix ?? '').trim().replace(/^\/+|\/+$/g, '')}/lex/backup`.replace(/^\/+/, '');
  const latest = `${folder}/progress.json.gz`;
  return { store, latest, previous: `${folder}/progress.previous.json.gz`, location: [config.endpoint.trim(), config.bucket.trim(), latest].join(' ') };
}

export interface BackupState {
  installId: string;
  location: string | null;
  backedUpAt: string | null;
  /** The version of the latest file that this phone wrote or restored. Any other is not ours to replace. */
  etag: string | null;
  fingerprint: string | null;
  previousAt: string | null;
  /** The version of a backup found in the storage that this phone has no part in. */
  foreign: string | null;
  error: { message: string; at: string } | null;
}

const EMPTY = { location: null, backedUpAt: null, etag: null, fingerprint: null, previousAt: null, foreign: null, error: null };

const newInstallId = () => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 8).padEnd(6, '0')).join('');

/** The state for a storage; that of any other is as good as none. */
export async function getBackupState(db: SqlDriver, location: string | null): Promise<BackupState> {
  const saved = await getSetting(db, STATE_KEY);
  const state: BackupState | null = saved ? JSON.parse(saved) : null;
  if (state && state.location === location) return state;
  return { ...EMPTY, installId: state?.installId ?? newInstallId(), location };
}

const saveState = (db: SqlDriver, state: BackupState) => setSetting(db, STATE_KEY, JSON.stringify(state));

const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

/**
 * - `auto`: only if there is something new and the last backup is not recent.
 * - `manual`: at once.
 * - `replace`: at once, even over a backup this phone has no part in.
 */
export type BackupMode = 'auto' | 'manual' | 'replace';
export type BackupOutcome = 'saved' | 'skipped' | 'foreign';

/**
 * Saves a snapshot to the storage. A backup made by another phone, or by this one before the
 * app was reinstalled, is never replaced unasked: a new install would otherwise wipe out the
 * very backup it needs. The outcome and any failure are also kept in the state.
 */
export async function runBackup(db: SqlDriver, place: BackupPlace, mode: BackupMode, now = new Date()): Promise<BackupOutcome> {
  let state = await getBackupState(db, place.location);
  const { store, latest, previous } = place;
  try {
    // Taken first: a change made while this runs then counts as new next time.
    const mark = await fingerprint(db);
    if (mode === 'auto') {
      const age = state.backedUpAt == null ? Infinity : now.getTime() - Date.parse(state.backedUpAt);
      // A negative age means the clock was put back.
      if (mark == null || mark === state.fingerprint || (age >= 0 && age < MIN_INTERVAL_MS)) return 'skipped';
    }

    const found = await store.stat(latest);
    if (found && found.etag !== state.etag && mode !== 'replace') {
      if (found.etag === state.foreign || !(await isOwn(store, latest, state.installId))) {
        await saveState(db, { ...state, foreign: found.etag, error: null });
        return 'foreign';
      }
    }

    const body = encodeSnapshot(await readSnapshot(db, state.installId, now));
    const previousAge = state.previousAt == null ? Infinity : Math.abs(now.getTime() - Date.parse(state.previousAt));
    if (found && (mode === 'replace' || previousAge >= PREVIOUS_AGE_MS)) {
      await store.copy(latest, previous);
      state = { ...state, previousAt: now.toISOString() };
    }
    const { etag } = await store.write(latest, body, 'application/gzip');
    await saveState(db, { ...state, etag, fingerprint: mark, backedUpAt: now.toISOString(), foreign: null, error: null });
    return 'saved';
  } catch (e) {
    await saveState(db, { ...state, error: { message: messageOf(e), at: now.toISOString() } });
    throw e;
  }
}

/** An upload whose answer never arrived leaves a version we do not recognise, but did write. */
async function isOwn(store: FileStore, key: string, installId: string): Promise<boolean> {
  const file = await store.read(key);
  if (!file) return true;
  try {
    return decodeSnapshot(file.body).installId === installId;
  } catch (e) {
    if (e instanceof BackupError) return false;
    throw e;
  }
}

export interface FoundBackup {
  snapshot: Snapshot;
  /** The version of the latest file, even if it was unreadable and this is the previous one. */
  etag: string | null;
  isPrevious: boolean;
}

/** The latest backup in the storage, or the one before if that is missing or damaged. Null if there is none. */
export async function findBackup({ store, latest, previous }: BackupPlace): Promise<FoundBackup | null> {
  const file = await store.read(latest);
  let failure: unknown = null;
  if (file) {
    try {
      return { snapshot: decodeSnapshot(file.body), etag: file.etag, isPrevious: false };
    } catch (e) {
      if (e instanceof BackupError && e.code === 'newer') throw e;
      failure = e;
    }
  }
  const older = await store.read(previous);
  if (older) return { snapshot: decodeSnapshot(older.body), etag: file?.etag ?? null, isPrevious: true };
  if (failure) throw failure;
  return null;
}

/** Merges a backup into the database. This phone then carries on from it, and may replace it. */
export async function restoreBackup(db: SqlDriver, place: BackupPlace, found: FoundBackup, now = new Date()): Promise<MergeResult> {
  const result = await mergeSnapshot(db, found.snapshot);
  const state = await getBackupState(db, place.location);
  await saveState(db, {
    ...state,
    etag: found.etag,
    // What is here now is more than what the backup holds.
    fingerprint: null,
    // The good copy must not be replaced by the damaged one at the next backup.
    previousAt: found.isPrevious ? now.toISOString() : state.previousAt,
    foreign: null,
    error: null,
  });
  return result;
}
