import { describe, expect, it, vi } from 'vitest';

import { createSource } from './index';
import { describePath, S3Source } from './s3';
import type { S3Config } from './types';

const config: S3Config = {
  endpoint: 'https://acc.r2.cloudflarestorage.com',
  region: 'auto',
  bucket: 'books',
  accessKeyId: 'id',
  secretAccessKey: 'secret',
};

const object = (key: string) =>
  `<Contents><Key>${key}</Key><LastModified>2026-01-02T03:04:05.000Z</LastModified>` +
  `<ETag>&quot;abc&quot;</ETag><Size>42</Size></Contents>`;

const listing = (keys: string[], extra = '<IsTruncated>false</IsTruncated>') =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
  `${extra}${keys.map(object).join('')}</ListBucketResult>`;

const s3Error = (status: number, code: string, message = '') =>
  new Response(`<Error><Code>${code}</Code><Message>${message}</Message></Error>`, { status });

function setup(overrides: Partial<S3Config>, ...responses: (Response | Error)[]) {
  const fetch = vi.fn(async (_url: string) => {
    const next = responses.shift()!;
    if (next instanceof Error) throw next;
    return next;
  });
  const source = new S3Source(
    { ...config, ...overrides },
    { fetch: fetch as unknown as typeof globalThis.fetch },
  );
  return { source, url: (call = 0) => new URL(fetch.mock.calls[call][0]) };
}

describe('list', () => {
  it('describes a single book, ignoring other files', async () => {
    const { source } = setup(
      {},
      new Response(
        listing([
          'Gabriel García Márquez/A+B/libro.epub',
          'Gabriel García Márquez/A+B/cover.jpg',
          'Gabriel García Márquez/A+B/._libro.epub',
        ]),
      ),
    );
    expect(await source.list()).toEqual([
      {
        key: 'Gabriel García Márquez/A+B/libro.epub',
        title: 'A+B',
        author: 'Gabriel García Márquez',
        size: 42,
        modified: '2026-01-02T03:04:05.000Z',
        coverKey: 'Gabriel García Márquez/A+B/cover.jpg',
      },
    ]);
  });

  it('follows continuation tokens and handles full pages', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => `A/${String(i).padStart(4, '0')}/b.epub`);
    const { source, url } = setup(
      {},
      new Response(
        listing(full, '<IsTruncated>true</IsTruncated><NextContinuationToken>1/a+b=</NextContinuationToken>'),
      ),
      new Response(listing(['B/007/b.epub'])),
    );
    const books = await source.list();
    expect(books).toHaveLength(1001);
    expect(books[1000]).toMatchObject({ author: 'B', title: '007', coverKey: null });
    expect(url(0).searchParams.has('continuation-token')).toBe(false);
    expect(url(1).searchParams.get('continuation-token')).toBe('1/a+b=');
  });

  it('normalises the prefix and leaves it out of the author', async () => {
    const { source, url } = setup(
      { prefix: '/mis libros' },
      new Response(listing(['mis libros/Author/Title/b.EPUB'])),
    );
    expect(await source.list()).toMatchObject([{ author: 'Author', title: 'Title' }]);
    expect(url().searchParams.get('prefix')).toBe('mis libros/');
  });

  it('accepts an empty bucket and decodes XML entities exactly once', async () => {
    const { source } = setup(
      {},
      new Response(listing([])),
      new Response(listing(['O&#39;Neil&#x20;&amp;amp;/T &amp;#39; &quot;U&quot;/100%25+.epub'])),
    );
    expect(await source.list()).toEqual([]);
    expect(await source.list()).toMatchObject([
      { key: `O'Neil &amp;/T &#39; "U"/100%25+.epub` },
    ]);
  });
});

it.each([
  ['Author/Title/book.epub', 'Author', 'Title'],
  ['Author/Series/Title/book.epub', 'Author', 'Title'],
  ['Author/Some Book.epub', 'Author', 'Some Book'],
  ['Some Book.EPUB', null, 'Some Book'],
  ['Garci\u0301a/T/b.epub', 'Garc\u00eda', 'T'],
])('describePath(%s)', (path, author, title) => {
  expect(describePath(path)).toEqual({ author, title });
});

describe('addressing', () => {
  it.each<[string, Partial<S3Config>, string]>([
    ['path style', {}, 'https://acc.r2.cloudflarestorage.com/books/a%20b.epub'],
    ['virtual hosted', { pathStyle: false }, 'https://books.acc.r2.cloudflarestorage.com/a%20b.epub'],
    ['pasted with bucket', { endpoint: ' https://acc.r2.cloudflarestorage.com/books/ ' }, 'https://acc.r2.cloudflarestorage.com/books/a%20b.epub'],
    ['no scheme, default port', { endpoint: 'S3.example.com:443' }, 'https://s3.example.com/books/a%20b.epub'],
    ['custom port', { endpoint: 'http://10.0.2.2:9000' }, 'http://10.0.2.2:9000/books/a%20b.epub'],
  ])('%s', async (_, overrides, expected) => {
    const { url, headers } = await createSource({ kind: 's3', ...config, ...overrides }).downloadUrl('a b.epub');
    expect(url.split('?')[0]).toBe(expected);
    expect(headers).toEqual({});
  });

  it('rejects an unusable endpoint', () => {
    expect(() => setup({ endpoint: 'ftp://x' })).toThrow(expect.objectContaining({ code: 'config' }));
  });
});

describe('test', () => {
  it.each([
    ['bad key id', s3Error(403, 'InvalidAccessKeyId'), 'auth'],
    ['bad secret', s3Error(403, 'SignatureDoesNotMatch'), 'auth'],
    ['no permission', s3Error(403, 'AccessDenied'), 'auth'],
    ['malformed R2 key id', s3Error(400, 'InvalidArgument', 'Credential access key has length 2, should be 32'), 'auth'],
    ['no bucket', s3Error(404, 'NoSuchBucket'), 'not_found'],
    ['wrong region', s3Error(400, 'AuthorizationHeaderMalformed'), 'config'],
    ['not S3', new Response('<!doctype html><p>hello<br></html>'), 'config'],
    ['server error', new Response('oops', { status: 500 }), 'unknown'],
    ['offline', new TypeError('Network request failed'), 'network'],
  ])('%s', async (_, response, code) => {
    await expect(setup({}, response).source.test()).rejects.toMatchObject({ name: 'SourceError', code });
  });

  it('resolves for a readable bucket', async () => {
    await expect(setup({}, new Response(listing([]))).source.test()).resolves.toBeUndefined();
  });
});
