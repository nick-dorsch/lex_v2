// Runs against tools/dev-s3 (start it, seed it, then):
//   LEX_S3_ENDPOINT=http://127.0.0.1:9000 npx vitest run src/sources
import { describe, expect, it } from 'vitest';

import { S3Source } from './s3';
import type { S3Config } from './types';

const endpoint = process.env.LEX_S3_ENDPOINT;

describe.skipIf(!endpoint)('S3Source against a real server', () => {
  const config: S3Config = {
    endpoint: endpoint ?? '',
    region: process.env.LEX_S3_REGION ?? 'us-east-1',
    bucket: process.env.LEX_S3_BUCKET ?? 'lex-books',
    accessKeyId: process.env.LEX_S3_ACCESS_KEY_ID ?? 'lexdev',
    secretAccessKey: process.env.LEX_S3_SECRET_ACCESS_KEY ?? 'lexdevsecret',
  };

  it('lists and downloads every book and cover', { timeout: 60_000 }, async () => {
    const source = new S3Source(config);
    await source.test();
    const books = await source.list();
    expect(books.length).toBeGreaterThan(0);
    for (const book of books) {
      expect(book.author).not.toBeNull();
      const file = await download(source, book.key);
      expect(file.length).toBe(book.size);
      expect(file.subarray(0, 2).toString()).toBe('PK');
      if (book.coverKey) {
        expect((await download(source, book.coverKey)).subarray(0, 2).toString('hex')).toBe('ffd8');
      }
    }
  });

  it.each<[string, Partial<S3Config>, string]>([
    ['access key id', { accessKeyId: 'nobody' }, 'auth'],
    ['secret', { secretAccessKey: 'wrong' }, 'auth'],
    ['bucket', { bucket: 'no-such-bucket' }, 'not_found'],
    ['region', { region: 'eu-west-9' }, 'config'],
    ['port', { endpoint: 'http://127.0.0.1:1' }, 'network'],
  ])('reports a wrong %s', async (_, wrong, code) => {
    await expect(new S3Source({ ...config, ...wrong }).test()).rejects.toMatchObject({ code });
  });
});

async function download(source: S3Source, key: string): Promise<Buffer> {
  const { url, headers } = await source.downloadUrl(key);
  const response = await fetch(url, { headers });
  expect(response.status).toBe(200);
  return Buffer.from(await response.arrayBuffer());
}
