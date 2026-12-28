export interface RemoteBook {
  /** Stable id within the source (the S3 object key). */
  key: string;
  title: string;
  author: string | null;
  size: number | null;
  /** ISO 8601 */
  modified: string | null;
  /** Sibling `cover.jpg`, if there is one. Fetch it with `downloadUrl`, like a book. */
  coverKey: string | null;
}

export interface DownloadRequest {
  url: string;
  headers: Record<string, string>;
}

/** Small files of the app's own, kept beside the books. Every method rejects with a `SourceError`. */
export interface FileStore {
  /** The file's version tag, which changes with its contents; null if there is no such file. */
  stat(key: string): Promise<{ etag: string } | null>;
  /** The whole file, or null if there is no such file. */
  read(key: string): Promise<{ body: Uint8Array; etag: string } | null>;
  /** Creates or replaces a file, all of it or nothing. */
  write(key: string, body: Uint8Array, contentType: string): Promise<{ etag: string }>;
  copy(from: string, to: string): Promise<void>;
}

/** Every method rejects with a `SourceError`. */
export interface BookSource extends FileStore {
  /** All `.epub` files in the source, sorted by key. */
  list(): Promise<RemoteBook[]>;
  /** A short-lived request that a native downloader can GET. Do not persist it. */
  downloadUrl(key: string): Promise<DownloadRequest>;
  /** Resolves if the source is reachable and readable with the configured credentials. */
  test(): Promise<void>;
}

export interface S3Config {
  /** e.g. `https://<account>.r2.cloudflarestorage.com`; https is assumed if there is no scheme. */
  endpoint: string;
  /** `auto` for Cloudflare R2. */
  region: string;
  bucket: string;
  /** Folder within the bucket that holds the `Author/Title/book.epub` tree. */
  prefix?: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `endpoint/bucket/key` (default) rather than `bucket.endpoint/key`. */
  pathStyle?: boolean;
}

export type SourceConfig = { kind: 's3' } & S3Config;

export type SourceErrorCode =
  /** Credentials rejected or lacking permission. */
  | 'auth'
  /** Bucket or file does not exist. */
  | 'not_found'
  /** Server unreachable or timed out. */
  | 'network'
  /** A setting such as the endpoint or region is wrong. */
  | 'config'
  | 'unknown';

/** `message` is written to be shown to the user. */
export class SourceError extends Error {
  readonly code: SourceErrorCode;

  constructor(code: SourceErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SourceError';
    this.code = code;
  }
}
