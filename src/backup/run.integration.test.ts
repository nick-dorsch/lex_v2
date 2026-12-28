// Runs against tools/dev-s3 (start it, then):
//   LEX_S3_ENDPOINT=http://127.0.0.1:9000 npx vitest run src/backup
// Only ever writes under lex-backup-test/, and removes what it wrote.
import { afterAll, describe, expect, it } from 'vitest';

import type { SqlDriver } from '@/db/driver';
import { openNodeDriver } from '@/db/drivers/node';
import { migrate } from '@/db/schema';
import { setWordStatus } from '@/db/store';
import { S3Source } from '@/sources/s3';
import { signHeaders } from '@/sources/sigv4';

import { backupPlace, findBackup, restoreBackup, runBackup } from './run';

const endpoint = process.env.LEX_S3_ENDPOINT;

// Deletes files, so never against a storage that is not on this machine.
describe.skipIf(!endpoint || !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(endpoint))('backups on a real server', () => {
  const config = {
    endpoint: endpoint ?? '',
    region: process.env.LEX_S3_REGION ?? 'us-east-1',
    bucket: process.env.LEX_S3_BUCKET ?? 'lex-books',
    prefix: `lex-backup-test/año ${Date.now()}`,
    accessKeyId: process.env.LEX_S3_ACCESS_KEY_ID ?? 'lexdev',
    secretAccessKey: process.env.LEX_S3_SECRET_ACCESS_KEY ?? 'lexdevsecret',
  };
  const place = () => backupPlace(new S3Source(config), config);

  afterAll(async () => {
    for (const key of [place().latest, place().previous]) {
      const path = `/${config.bucket}/${key}`;
      const url = new URL(config.endpoint);
      const headers = signHeaders({ method: 'DELETE', host: url.host, path }, { ...config, now: new Date() });
      expect((await fetch(`${url.origin}${encodeURI(path)}`, { method: 'DELETE', headers })).status).toBe(204);
    }
  });

  const open = async (): Promise<SqlDriver> => {
    const db = openNodeDriver();
    await migrate(db);
    return db;
  };

  it('saves, replaces, finds and restores', { timeout: 60_000 }, async () => {
    const phone = await open();
    expect(await findBackup(place())).toBeNull();
    await setWordStatus(phone, 'es', 'añoranza', 'learning');
    expect(await runBackup(phone, place(), 'auto')).toBe('saved');
    await setWordStatus(phone, 'es', 'gato', 'known');
    expect(await runBackup(phone, place(), 'manual')).toBe('saved');
    expect((await place().store.read(place().previous))?.body.length).toBeGreaterThan(0);

    const fresh = await open();
    await setWordStatus(fresh, 'es', 'pan', 'known');
    expect(await runBackup(fresh, place(), 'auto')).toBe('foreign');
    expect(await restoreBackup(fresh, place(), (await findBackup(place()))!)).toMatchObject({ wordsAdded: 2 });
    expect(await runBackup(fresh, place(), 'auto')).toBe('saved');
    expect((await findBackup(place()))?.snapshot.words.map((w) => w.word)).toEqual(['añoranza', 'gato', 'pan']);
  });
});
