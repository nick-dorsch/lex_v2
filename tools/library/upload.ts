// Uploads the books of one language from a Calibre library to S3-compatible storage, laid out
// as the app expects: Author/Title/book.epub (+ cover.jpg). Safe to re-run: files already in
// the bucket with the same size are skipped. Nothing is ever deleted from the bucket.
//
//   node --env-file=.env.storage tools/library/upload.ts [--library <dir>] [--lang es]
//        [--dictionary] [--dry-run]
//
// Storage settings come from the environment (see .env.storage.example). Needs the `aws` CLI.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    library: { type: 'string', default: join(homedir(), 'Calibre Library') },
    lang: { type: 'string', default: 'es' },
    dictionary: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
  },
});

/** Calibre stores ISO 639-2 codes; the app uses ISO 639-1. */
const CALIBRE_CODES: Record<string, string[]> = {
  es: ['spa'], en: ['eng'], fr: ['fra', 'fre'], de: ['deu', 'ger'], it: ['ita'], pt: ['por'],
};

function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value == null || value === '') fail(`${name} is not set. Copy .env.storage.example to .env.storage and fill it in.`);
  return value;
}
function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

const bucket = env('LEX_S3_BUCKET');
// Cloudflare's dashboard shows the endpoint with the bucket appended; the CLI wants it without.
const endpoint = env('LEX_S3_ENDPOINT').replace(/\/+$/, '').replace(new RegExp(`/${bucket}$`), '');
const prefix = (process.env.LEX_S3_PREFIX ?? '').replace(/^\/+|\/+$/g, '');
const awsEnv = {
  ...process.env,
  AWS_ACCESS_KEY_ID: env('LEX_S3_ACCESS_KEY_ID'),
  AWS_SECRET_ACCESS_KEY: env('LEX_S3_SECRET_ACCESS_KEY'),
  AWS_DEFAULT_REGION: env('LEX_S3_REGION', 'auto'),
  // Newer CLI versions send checksums that R2 and some other S3-compatible services reject.
  AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required',
  AWS_RESPONSE_CHECKSUM_VALIDATION: 'when_required',
};
function aws(...argv: string[]): string {
  try {
    return execFileSync('aws', ['--endpoint-url', endpoint, ...argv], {
      env: awsEnv,
      encoding: 'utf8',
      maxBuffer: 256 << 20,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    const error = e as NodeJS.ErrnoException & { stderr?: string };
    if (error.code === 'ENOENT') fail('the `aws` command was not found. Run this inside `nix develop`.');
    fail(error.stderr?.trim() || error.message);
  }
}
const keyOf = (path: string) => (prefix ? `${prefix}/${path}` : path);

/** Folder names: keep accents, drop what would break a path, and the store's edition suffixes. */
function folderName(name: string): string {
  return name
    .replace(/\s*\((Spanish|English|French|German|Italian|Portuguese) Edition\)/gi, '')
    .replace(/[/\\]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

// --- What is in the library ---------------------------------------------------

const codes = CALIBRE_CODES[args.lang] ?? fail(`unknown language "${args.lang}"; add it to CALIBRE_CODES`);
const dbPath = join(args.library, 'metadata.db');
if (!existsSync(dbPath)) fail(`no Calibre library at ${args.library} (metadata.db not found)`);
// immutable: never write to (or lock) Calibre's database, even if Calibre is open.
const db = new DatabaseSync(`file:${encodeURI(dbPath)}?mode=ro&immutable=1`, { readOnly: true });

interface BookRow { id: number; title: string; path: string; has_cover: number; authors: string | null; langs: string | null }
const rows = db
  .prepare(
    `SELECT b.id, b.title, b.path, b.has_cover,
       (SELECT group_concat(a.name, ' & ') FROM books_authors_link l JOIN authors a ON a.id = l.author WHERE l.book = b.id) AS authors,
       (SELECT group_concat(g.lang_code) FROM books_languages_link l JOIN languages g ON g.id = l.lang_code WHERE l.book = b.id) AS langs
     FROM books b ORDER BY b.author_sort, b.sort`,
  )
  .all() as unknown as BookRow[];

interface Upload { file: string; key: string; size: number }
const uploads: Upload[] = [];
const skipped: string[] = [];
let matched = 0;

for (const row of rows) {
  const langs = row.langs?.split(',') ?? [];
  if (langs.length === 0) {
    skipped.push(`${row.title}: no language set in Calibre`);
    continue;
  }
  if (!langs.some((l) => codes.includes(l))) continue;
  const dir = join(args.library, row.path);
  const epub = existsSync(dir) ? readdirSync(dir).find((f) => f.toLowerCase().endsWith('.epub')) : undefined;
  if (!epub) {
    skipped.push(`${row.title}: no EPUB format`);
    continue;
  }
  matched++;
  // Calibre replaces commas in author names with "|".
  const author = folderName((row.authors ?? 'Unknown').split(' & ')[0].replace(/\|/g, ','));
  const folder = `${author}/${folderName(row.title)}`;
  const add = (file: string, name: string) => uploads.push({ file, key: keyOf(`${folder}/${name}`), size: statSync(file).size });
  add(join(dir, epub), 'book.epub');
  if (row.has_cover && existsSync(join(dir, 'cover.jpg'))) add(join(dir, 'cover.jpg'), 'cover.jpg');
}

if (args.dictionary) {
  const file = `.cache/dictionary/${args.lang}-en.db`;
  if (!existsSync(file)) fail(`${file} not found; build it first: node tools/dictionary/build.ts --lang ${args.lang} --download --output ${file}`);
  uploads.push({ file, key: keyOf(`lex/dictionaries/${args.lang}-en.db`), size: statSync(file).size });
}

// --- What is already in the bucket --------------------------------------------

const remote = new Map<string, number>();
let token: string | undefined;
do {
  const page = JSON.parse(
    aws('s3api', 'list-objects-v2', '--bucket', bucket, '--output', 'json', ...(prefix ? ['--prefix', `${prefix}/`] : []), ...(token ? ['--continuation-token', token] : [])) || '{}',
  );
  for (const o of page.Contents ?? []) remote.set(o.Key, o.Size);
  token = page.NextContinuationToken;
} while (token);

// --- Upload what is new or changed ---------------------------------------------

const pending = uploads.filter((u) => remote.get(u.key) !== u.size);
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
console.log(`${matched} ${args.lang} books in ${args.library}; ${uploads.length - pending.length} files already in s3://${bucket}, ${pending.length} to upload (${mb(pending.reduce((n, u) => n + u.size, 0))})`);

for (const [i, u] of pending.entries()) {
  console.log(`${args['dry-run'] ? 'would upload' : `[${i + 1}/${pending.length}]`} ${u.key} (${mb(u.size)})`);
  if (!args['dry-run']) aws('s3', 'cp', '--only-show-errors', u.file, `s3://${bucket}/${u.key}`);
}

for (const line of skipped) console.log(`skipped ${line}`);
const wanted = new Set(uploads.map((u) => u.key));
const orphans = [...remote.keys()].filter((k) => k.endsWith('.epub') && !wanted.has(k));
if (orphans.length) console.log(`\nIn the bucket but not in this library (left alone):\n${orphans.map((k) => `  ${k}`).join('\n')}`);
