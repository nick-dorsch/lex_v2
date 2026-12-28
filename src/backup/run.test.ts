import { beforeEach, expect, it } from 'vitest';

import type { SqlDriver } from '@/db/driver';
import { openNodeDriver } from '@/db/drivers/node';
import { migrate } from '@/db/schema';
import * as store from '@/db/store';
import type { FileStore } from '@/sources';

import { backupPlace, findBackup, getBackupState, MIN_INTERVAL_MS, restoreBackup, runBackup, type BackupPlace } from './run';
import { decodeSnapshot } from './snapshot';

class MemoryStore implements FileStore {
  files = new Map<string, { body: Uint8Array; etag: string }>();
  failure: Error | null = null;
  /** Saves the file, then loses the answer. */
  loseAnswer = false;
  private versions = 0;

  async stat(key: string) {
    if (this.failure) throw this.failure;
    return this.files.get(key) ?? null;
  }
  async read(key: string) {
    return this.files.get(key) ?? null;
  }
  async write(key: string, body: Uint8Array) {
    const file = { body, etag: `v${++this.versions}` };
    this.files.set(key, file);
    if (this.loseAnswer) throw new Error('timeout');
    return file;
  }
  async copy(from: string, to: string) {
    this.files.set(to, this.files.get(from)!);
  }
}

const start = Date.parse('2026-12-29T12:00:00Z');
const at = (minutes: number) => new Date(start + minutes * 60_000);

let files: MemoryStore;
let place: BackupPlace;
let phone: SqlDriver;

const open = async () => {
  const db = openNodeDriver();
  await migrate(db);
  return db;
};
const learn = (db: SqlDriver, word: string) => store.setWordStatus(db, 'es', word, 'learning');
const state = (db: SqlDriver) => getBackupState(db, place.location);
const saved = (key: string) => decodeSnapshot(files.files.get(key)!.body).words.map((w) => w.word);

beforeEach(async () => {
  files = new MemoryStore();
  place = backupPlace(files, { endpoint: 'https://e', bucket: 'b', prefix: '/libros/' });
  phone = await open();
  await learn(phone, 'uno');
});

it('is kept beside the dictionaries', () => {
  expect(place).toMatchObject({ latest: 'libros/lex/backup/progress.json.gz', previous: 'libros/lex/backup/progress.previous.json.gz' });
  expect(backupPlace(files, { endpoint: 'e', bucket: 'b' }).latest).toBe('lex/backup/progress.json.gz');
});

it('runs by itself only when there is something new and some time has passed', async () => {
  expect(await runBackup(await open(), place, 'auto', at(0))).toBe('skipped');
  expect(await runBackup(phone, place, 'auto', at(0))).toBe('saved');
  await learn(phone, 'dos');
  expect(await runBackup(phone, place, 'auto', at(10))).toBe('skipped');
  expect(await runBackup(phone, place, 'auto', at(MIN_INTERVAL_MS / 60_000))).toBe('saved');
  expect(await runBackup(phone, place, 'auto', at(1000))).toBe('skipped');
  expect(await runBackup(phone, place, 'manual', at(1001))).toBe('saved');
  expect(saved(place.latest)).toEqual(['dos', 'uno']);
  expect(await state(phone)).toMatchObject({ backedUpAt: at(1001).toISOString(), error: null, foreign: null });
});

it('keeps a previous backup from a day or more ago', async () => {
  await runBackup(phone, place, 'manual', at(0));
  expect(files.files.has(place.previous)).toBe(false);
  await learn(phone, 'dos');
  await runBackup(phone, place, 'manual', at(60));
  await learn(phone, 'tres');
  await runBackup(phone, place, 'manual', at(120));
  expect(saved(place.previous)).toEqual(['uno']);
  await runBackup(phone, place, 'manual', at(60 + 24 * 60));
  expect(saved(place.previous)).toEqual(['dos', 'tres', 'uno']);
});

it('never replaces the backup a new install needs, until it is restored', async () => {
  await runBackup(phone, place, 'manual', at(0));
  const fresh = await open();
  await learn(fresh, 'nuevo');
  expect(await runBackup(fresh, place, 'auto', at(60))).toBe('foreign');
  expect(await runBackup(fresh, place, 'manual', at(61))).toBe('foreign');
  expect(saved(place.latest)).toEqual(['uno']);
  expect((await state(fresh)).foreign).toBe('v1');

  await restoreBackup(fresh, place, (await findBackup(place))!);
  expect((await state(fresh)).foreign).toBeNull();
  expect(await runBackup(fresh, place, 'auto', at(62))).toBe('saved');
  expect(saved(place.latest)).toEqual(['nuevo', 'uno']);
  // And now the first phone holds off in turn.
  await learn(phone, 'dos');
  expect(await runBackup(phone, place, 'auto', at(120))).toBe('foreign');
});

it('replaces such a backup when told to, keeping it as the previous one', async () => {
  await runBackup(phone, place, 'manual', at(0));
  const fresh = await open();
  await learn(fresh, 'nuevo');
  expect(await runBackup(fresh, place, 'replace', at(60))).toBe('saved');
  expect([saved(place.latest), saved(place.previous)]).toEqual([['nuevo'], ['uno']]);
});

it('knows its own upload even if the answer was lost', async () => {
  files.loseAnswer = true;
  await expect(runBackup(phone, place, 'auto', at(0))).rejects.toThrow('timeout');
  files.loseAnswer = false;
  expect(await runBackup(phone, place, 'auto', at(1))).toBe('saved');
});

it('records a failure until a backup succeeds, and tries again without waiting', async () => {
  await runBackup(phone, place, 'auto', at(0));
  await learn(phone, 'dos');
  files.failure = new Error('No connection.');
  await expect(runBackup(phone, place, 'auto', at(40))).rejects.toThrow();
  expect(await state(phone)).toMatchObject({ error: { message: 'No connection.', at: at(40).toISOString() }, backedUpAt: at(0).toISOString() });
  files.failure = null;
  expect(await runBackup(phone, place, 'auto', at(41))).toBe('saved');
  expect((await state(phone)).error).toBeNull();
});

it('falls back to the previous backup if the latest is damaged, and does not then lose it', async () => {
  await runBackup(phone, place, 'manual', at(0));
  await runBackup(phone, place, 'manual', at(1));
  files.files.set(place.latest, { body: new Uint8Array([1, 2, 3]), etag: 'bad' });
  const fresh = await open();
  const found = (await findBackup(place))!;
  expect(found.isPrevious).toBe(true);
  await restoreBackup(fresh, place, found, at(2));
  expect(await runBackup(fresh, place, 'manual', at(3))).toBe('saved');
  expect([saved(place.latest), saved(place.previous)]).toEqual([['uno'], ['uno']]);

  files.files.delete(place.previous);
  files.files.set(place.latest, { body: new Uint8Array([1]), etag: 'bad' });
  await expect(findBackup(place)).rejects.toMatchObject({ code: 'damaged' });
  files.files.clear();
  expect(await findBackup(place)).toBeNull();
});

it('starts afresh with another storage', async () => {
  await runBackup(phone, place, 'manual', at(0));
  const { installId } = await state(phone);
  place = backupPlace(files, { endpoint: 'https://e', bucket: 'other' });
  expect(await state(phone)).toMatchObject({ installId, backedUpAt: null, etag: null });
  expect(await runBackup(phone, place, 'auto', at(1))).toBe('saved');
});
