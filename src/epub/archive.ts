import { strFromU8, unzipSync } from 'fflate';

import { decodeCp1252 } from './content';

export class EpubError extends Error {
  constructor(
    readonly code: 'invalid' | 'drm',
    message: string,
  ) {
    super(message);
    this.name = 'EpubError';
  }
}

/** Zip access that only inflates what is asked for, so image-heavy books stay cheap. */
export class Archive {
  readonly names: string[] = [];
  private readonly byKey = new Map<string, string>();
  private files: Record<string, Uint8Array> = {};

  constructor(private readonly bytes: Uint8Array) {
    try {
      unzipSync(bytes, {
        filter: ({ name }) => {
          this.names.push(name);
          this.byKey.set(key(name), name);
          return false;
        },
      });
    } catch {
      throw new EpubError('invalid', 'Not a valid EPUB: the file is not a readable zip archive');
    }
  }

  /** Inflates a batch of entries at once; each unzip pass rescans the zip directory. */
  load(paths: string[]): void {
    const wanted = new Set(paths.map((p) => this.find(p)).filter((n) => n !== undefined && !(n in this.files)));
    if (wanted.size === 0) return;
    try {
      Object.assign(this.files, unzipSync(this.bytes, { filter: ({ name }) => wanted.has(name) }));
    } catch {
      throw new EpubError('invalid', 'Not a valid EPUB: the archive is corrupt');
    }
  }

  read(path: string): Uint8Array | null {
    this.load([path]);
    const name = this.find(path);
    return name === undefined ? null : (this.files[name] ?? null);
  }

  readText(path: string): string | null {
    const bytes = this.read(path);
    return bytes && decodeText(bytes);
  }

  private find(path: string): string | undefined {
    return this.byKey.get(key(path));
  }
}

/** Manifests written on case-insensitive or NFD filesystems often disagree with the zip. */
function key(path: string): string {
  return path.normalize('NFC').toLowerCase();
}

/**
 * The declared encoding is ignored because it is often wrong: valid UTF-8 is
 * practically never anything else, and the legacy fallback is Windows-1252.
 */
export function decodeText(bytes: Uint8Array): string {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    const high = bytes[0] === 0xfe ? 0 : 1;
    const units: string[] = [];
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      units.push(String.fromCharCode((bytes[i + high] << 8) | bytes[i + 1 - high]));
    }
    return units.join('');
  }
  const text = strFromU8(bytes).replace(/^\uFEFF/, '');
  const invalid = text.match(/\uFFFD/g)?.length ?? 0;
  // A few bad bytes in a UTF-8 file are not worth garbling the rest of it.
  const valid = invalid && (text.match(/[^\x00-\x7F\uFFFD]/g)?.length ?? 0);
  return invalid > valid ? decodeCp1252(bytes) : text;
}

export function resolveHref(baseFile: string, href: string): { path: string; fragment: string | null } {
  const [target, fragment = null] = href.trim().split('#');
  let decoded = target;
  try {
    decoded = decodeURIComponent(target);
  } catch {
    // A literal % in the file name.
  }
  if (!decoded) return { path: baseFile, fragment };
  const segments = decoded.startsWith('/') ? [] : baseFile.split('/').slice(0, -1);
  for (const segment of decoded.split('/')) {
    if (segment === '..') segments.pop();
    else if (segment && segment !== '.') segments.push(segment);
  }
  return { path: segments.join('/'), fragment };
}
