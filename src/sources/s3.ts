import { XMLParser } from 'fast-xml-parser';
import { strFromU8 } from 'fflate';

import { encodePath, encodeQuery, presignQuery, sha256Hex, signHeaders, type Signer } from './sigv4';
import {
  SourceError,
  type BookSource,
  type DownloadRequest,
  type RemoteBook,
  type S3Config,
} from './types';

const PRESIGN_SECONDS = 60 * 60;
const TIMEOUT_MS = 30_000;
/** For requests that carry a whole file. */
const TRANSFER_TIMEOUT_MS = 2 * 60_000;

export interface S3SourceDeps {
  fetch?: typeof fetch;
  now?: () => Date;
}

interface S3Object {
  key: string;
  size: number | null;
  modified: string | null;
}

interface ListPage {
  objects: S3Object[];
  nextToken: string | null;
}

export class S3Source implements BookSource {
  private readonly origin: string;
  private readonly host: string;
  private readonly basePath: string;
  private readonly prefix: string;
  private readonly bucket: string;
  private readonly fetch: typeof fetch;
  private readonly signer: () => Signer;

  constructor(config: S3Config, deps: S3SourceDeps = {}) {
    // Values are typed or pasted on a phone, so tolerate stray whitespace.
    this.bucket = config.bucket.trim();
    const { scheme, host, path } = parseEndpoint(config.endpoint, this.bucket);
    const pathStyle = config.pathStyle ?? true;
    this.host = pathStyle ? host : `${this.bucket}.${host}`;
    this.origin = `${scheme}://${this.host}`;
    this.basePath = pathStyle ? `${path}/${this.bucket}` : path;

    const prefix = (config.prefix ?? '').trim().replace(/^\/+|\/+$/g, '');
    this.prefix = prefix && `${prefix}/`;

    this.fetch = deps.fetch ?? ((input, init) => fetch(input, init));
    const now = deps.now ?? (() => new Date());
    this.signer = () => ({
      accessKeyId: config.accessKeyId.trim(),
      secretAccessKey: config.secretAccessKey.trim(),
      region: config.region.trim(),
      now: now(),
    });
  }

  async list(): Promise<RemoteBook[]> {
    const objects: S3Object[] = [];
    let token: string | null = null;
    do {
      const page: ListPage = await this.listPage(token ? { 'continuation-token': token } : {});
      objects.push(...page.objects);
      token = page.nextToken;
    } while (token);
    return toBooks(objects, this.prefix);
  }

  async downloadUrl(key: string): Promise<DownloadRequest> {
    const path = `${this.basePath}/${key}`;
    const query = presignQuery(
      { method: 'GET', host: this.host, path },
      this.signer(),
      PRESIGN_SECONDS,
    );
    return { url: `${this.origin}${encodePath(path)}?${query}`, headers: {} };
  }

  async test(): Promise<void> {
    await this.listPage({ 'max-keys': '1' });
  }

  async stat(key: string): Promise<{ etag: string } | null> {
    const response = await this.object('HEAD', key);
    if (response.status === 404) return null;
    if (response.status !== 200) throw toSourceError(response.status, '', this.bucket);
    return { etag: response.etag };
  }

  async read(key: string): Promise<{ body: Uint8Array; etag: string } | null> {
    const { status, etag, bytes } = await this.object('GET', key);
    if (status === 200) return { body: bytes, etag };
    const error = toSourceError(status, strFromU8(bytes), this.bucket);
    if (status === 404 && errorCode(error) !== 'NoSuchBucket') return null;
    throw error;
  }

  async write(key: string, body: Uint8Array, contentType: string): Promise<{ etag: string }> {
    const { status, etag, bytes } = await this.object('PUT', key, { body, contentType });
    if (status !== 200) throw toWriteError(status, strFromU8(bytes), this.bucket);
    return { etag };
  }

  async copy(from: string, to: string): Promise<void> {
    const headers = { 'x-amz-copy-source': encodePath(`/${this.bucket}/${from}`) };
    const { status, bytes } = await this.object('PUT', to, { headers });
    const body = strFromU8(bytes);
    // A copy that fails after it has begun is reported in the body of a 200.
    if (status !== 200 || parseXml(body)?.Error) throw toWriteError(status, body, this.bucket);
  }

  private async object(
    method: string,
    key: string,
    { body, contentType, headers }: { body?: Uint8Array; contentType?: string; headers?: Record<string, string> } = {},
  ) {
    const path = `${this.basePath}/${key}`;
    const signed = signHeaders(
      { method, host: this.host, path, headers: { ...headers, ...(body && { 'x-amz-content-sha256': sha256Hex(body) }) } },
      this.signer(),
    );
    const { response, body: bytes } = await this.send(
      `${this.origin}${encodePath(path)}`,
      // Left out of the signature, as HTTP clients may rewrite it.
      { method, headers: { ...signed, ...(contentType && { 'content-type': contentType }) }, body: body as BodyInit | undefined },
      async (r) => new Uint8Array(await r.arrayBuffer()),
      TRANSFER_TIMEOUT_MS,
    );
    return { status: response.status, etag: plainEtag(response.headers.get('etag')), bytes };
  }

  private async listPage(params: Record<string, string>): Promise<ListPage> {
    const query: Record<string, string> = {
      'list-type': '2',
      ...(this.prefix && { prefix: this.prefix }),
      ...params,
    };
    const path = this.basePath || '/';
    const { status, body } = await this.get(
      `${this.origin}${encodePath(path)}?${encodeQuery(query)}`,
      signHeaders({ method: 'GET', host: this.host, path, query }, this.signer()),
    );
    if (status !== 200) throw toSourceError(status, body, this.bucket);
    return parseListPage(body);
  }

  private async get(url: string, headers: Record<string, string>) {
    const { response, body } = await this.send(url, { headers }, (r) => r.text(), TIMEOUT_MS);
    return { status: response.status, body };
  }

  private async send<T>(url: string, init: RequestInit, read: (response: Response) => Promise<T>, timeout: number) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeout);
    try {
      const response = await this.fetch(url, { ...init, signal: abort.signal });
      return { response, body: await read(response) };
    } catch (cause) {
      throw new SourceError(
        'network',
        abort.signal.aborted
          ? `${this.host} took too long to respond.`
          : `Could not reach ${this.host}. Check the endpoint and your internet connection.`,
        { cause },
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

function parseEndpoint(endpoint: string, bucket: string) {
  const match = /^(?:(https?):\/\/)?([^/?#\s:]+(?::\d+)?)(\/[^?#\s]*)?$/i.exec(endpoint.trim());
  if (!match) throw new SourceError('config', 'The endpoint is not a valid web address.');
  if (!bucket) throw new SourceError('config', 'The bucket name is missing.');
  const scheme = (match[1] ?? 'https').toLowerCase();
  // HTTP clients leave the default port out of the Host header, which is signed.
  const host = match[2].toLowerCase().replace(scheme === 'https' ? /:443$/ : /:80$/, '');
  let path = (match[3] ?? '').replace(/\/+$/, '');
  // Cloudflare's dashboard shows the R2 endpoint with the bucket already appended.
  if (path.endsWith(`/${bucket}`)) path = path.slice(0, -bucket.length - 1);
  return { scheme, host, path };
}

const xml = new XMLParser({
  // Keep keys and tokens such as "007" as strings.
  parseTagValue: false,
  // Object keys may begin or end with a space.
  trimValues: false,
  // Without this, numeric entities are left alone, and some servers send `&#39;` for an apostrophe.
  htmlEntities: true,
  isArray: (name) => name === 'Contents',
});

function parseXml(body: string): Record<string, any> | null {
  try {
    return xml.parse(body);
  } catch {
    return null;
  }
}

function parseListPage(body: string): ListPage {
  const result = parseXml(body)?.ListBucketResult;
  if (result === undefined) {
    throw new SourceError(
      'config',
      'The server did not answer like S3 storage. Check that the endpoint is the S3 API address.',
    );
  }
  const contents: Record<string, string>[] = result.Contents ?? [];
  const truncated = result.IsTruncated === 'true';
  if (truncated && !result.NextContinuationToken) {
    throw new SourceError('unknown', 'The server returned an incomplete list of files.');
  }
  return {
    objects: contents.map((item) => ({
      key: item.Key,
      size: item.Size ? Number(item.Size) : null,
      modified: item.LastModified ?? null,
    })),
    nextToken: truncated ? result.NextContinuationToken : null,
  };
}

function toBooks(objects: S3Object[], prefix: string): RemoteBook[] {
  const keys = new Set(objects.map((o) => o.key));
  return objects
    .filter(({ key }) => /(^|\/)[^/.][^/]*\.epub$/i.test(key))
    .map(({ key, size, modified }) => {
      const coverKey = `${key.slice(0, key.lastIndexOf('/') + 1)}cover.jpg`;
      return {
        key,
        ...describePath(key.slice(prefix.length)),
        size,
        modified,
        coverKey: keys.has(coverKey) ? coverKey : null,
      };
    })
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}

/**
 * `Author/Title/book.epub`, also accepting `Author/book.epub`, a bare `book.epub`, and folders
 * between author and title such as `Author/Series/Title/book.epub`.
 */
export function describePath(path: string): { author: string | null; title: string } {
  // macOS uploads decomposed accents; compose them for display and search.
  const parts = path.normalize('NFC').split('/').filter(Boolean);
  const fileName = parts[parts.length - 1].replace(/\.epub$/i, '');
  return {
    author: parts.length > 1 ? parts[0] : null,
    title: parts.length > 2 ? parts[parts.length - 2] : fileName,
  };
}

/** Without the quotes, and without the mark a proxy adds when it recompresses the file. */
const plainEtag = (etag: string | null) => (etag ?? '').replace(/^W\//, '').replace(/"/g, '');

const errorCode = (error: SourceError) => (error.cause as { code?: string } | undefined)?.code;

/** Keys that can only read are common, and enough for everything else the app does. */
function toWriteError(status: number, body: string, bucket: string): SourceError {
  const error = toSourceError(status, body, bucket);
  if (error.code !== 'auth' || errorCode(error) !== 'AccessDenied') return error;
  return new SourceError('auth', `The access key may not save files in the bucket “${bucket}”. Give it permission to write.`, {
    cause: error.cause,
  });
}

function toSourceError(status: number, body: string, bucket: string): SourceError {
  const error = parseXml(body)?.Error;
  const code: string = error?.Code ?? '';
  const detail: string = error?.Message ?? '';
  const make = (kind: SourceError['code'], message: string) =>
    new SourceError(kind, message, { cause: { status, code, detail } });

  switch (code) {
    case 'InvalidAccessKeyId':
      return make('auth', 'The access key ID was not recognised.');
    case 'SignatureDoesNotMatch':
      return make('auth', 'The secret access key is incorrect.');
    case 'RequestTimeTooSkewed':
      return make('config', "The storage server rejected the request because this device's clock is wrong.");
    case 'NoSuchBucket':
      return make('not_found', `There is no bucket named “${bucket}”.`);
    case 'AuthorizationHeaderMalformed':
    case 'InvalidRegionName':
    case 'PermanentRedirect':
      return make('config', 'The region or endpoint does not match this bucket.');
  }
  // R2 rejects a key ID of the wrong length with a generic InvalidArgument.
  if (status === 401 || status === 403 || /access key/i.test(detail)) {
    return make('auth', `The credentials do not give access to the bucket “${bucket}”.`);
  }
  if (status === 404) {
    return make('not_found', `The bucket “${bucket}” was not found at this endpoint.`);
  }
  return make('unknown', `The storage server returned an error (${code || status}). ${detail}`.trim());
}
