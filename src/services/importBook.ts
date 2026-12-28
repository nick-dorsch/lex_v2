import { Directory, File, Paths } from 'expo-file-system';

import { applyPendingProgress } from '@/backup/merge';
import { baseLanguage, LANGUAGES } from '@/core/language';
import { insertBook } from '@/db/store';
import { parseEpub, segmentBook } from '@/epub';
import { indexBooks } from '@/review/store';
import type { RemoteBook } from '@/sources';

import { getDb } from './db';
import type { ConfiguredSource } from './sources';

export type ImportStage = 'downloading' | 'reading' | 'saving';

const DEFAULT_LANGUAGE = 'es';

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

/** Downloads an EPUB from the source, splits it into sentences and stores it. Returns the book id. */
export async function importBook(
  configured: ConfiguredSource,
  remote: RemoteBook,
  onStage: (stage: ImportStage) => void,
): Promise<number> {
  onStage('downloading');
  const request = await configured.source.downloadUrl(remote.key);
  const download = new File(Paths.cache, `import-${Date.now()}.epub`);
  await File.downloadFileAsync(request.url, download, { headers: request.headers });

  try {
    onStage('reading');
    // Yield so the stage label paints before the synchronous unzip/parse blocks the JS thread.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const parsed = parseEpub(new Uint8Array(await download.arrayBuffer()));
    const code = baseLanguage(parsed.language);
    const language = code && LANGUAGES[code] ? code : DEFAULT_LANGUAGE;
    const segmented = segmentBook(parsed, LANGUAGES[language]);
    if (segmented.sections.length === 0) throw new Error('This book has no readable text.');

    onStage('saving');
    let coverPath: string | null = null;
    if (parsed.cover) {
      const covers = new Directory(Paths.document, 'covers');
      if (!covers.exists) covers.create();
      const cover = new File(covers, `${Date.now()}.${EXTENSIONS[parsed.cover.mediaType] ?? 'img'}`);
      cover.write(parsed.cover.bytes);
      coverPath = cover.uri;
    }

    const db = await getDb();
    const id = await insertBook(db, {
      sourceId: configured.id,
      sourceKey: remote.key,
      title: parsed.title ?? remote.title,
      author: parsed.author ?? remote.author,
      language,
      coverPath,
      sections: segmented.sections,
    });
    // Revision orders words by how often they occur in the books.
    await indexBooks(db);
    // The book itself is in by now, so it opens from the start rather than not at all.
    await applyPendingProgress(db, id).catch(() => {});
    return id;
  } finally {
    if (download.exists) download.delete();
  }
}
