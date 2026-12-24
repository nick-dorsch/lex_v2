import { XMLParser } from 'fast-xml-parser';
import { Parser } from 'htmlparser2';

import { Archive, EpubError, resolveHref } from './archive';
import { cleanText, extractContent } from './content';

export interface ParsedEpub {
  title: string | null;
  /** First creator; null if absent. */
  author: string | null;
  /** Raw dc:language value, e.g. "es-ES". */
  language: string | null;
  cover: { bytes: Uint8Array; mediaType: string } | null;
  sections: { title: string | null; paragraphs: string[] }[];
}

interface ManifestItem {
  id: string;
  path: string;
  mediaType: string;
  properties: string[];
}

interface Package {
  title: string | null;
  author: string | null;
  language: string | null;
  items: ManifestItem[];
  /** Linear spine items in reading order. */
  spine: ManifestItem[];
  ncx: ManifestItem | undefined;
  /** Path named by <meta name="cover">, by manifest id or (incorrectly but commonly) by href. */
  coverItem: ManifestItem | undefined;
  guide: { type: string; path: string; fragment: string | null }[];
}

const LISTS = new Set(['rootfile', 'title', 'creator', 'language', 'meta', 'item', 'itemref', 'reference', 'navPoint', 'EncryptedData']);

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
  htmlEntities: true,
  isArray: (name) => LISTS.has(name),
});

/** Throws EpubError when the file is not a readable EPUB or its text is DRM-encrypted. */
export function parseEpub(bytes: Uint8Array): ParsedEpub {
  const archive = new Archive(bytes);
  const pkg = readPackage(archive);
  assertReadable(archive, pkg.spine);

  const nav = pkg.items.find((item) => item.properties.includes('nav'));
  archive.load([...pkg.spine, nav, pkg.ncx].flatMap((item) => (item ? [item.path] : [])));

  let toc = nav ? readNav(archive, nav.path) : new Map<string, string>();
  if (toc.size === 0 && pkg.ncx) toc = readNcx(archive, pkg.ncx.path);

  // A standalone table of contents page is navigation, not prose.
  const isTocPage = (path: string) =>
    path === nav?.path || pkg.guide.some((ref) => ref.type === 'toc' && !ref.fragment && ref.path === path);

  const sections: ParsedEpub['sections'] = [];
  for (const { path } of pkg.spine) {
    if (pkg.spine.length > 1 && isTocPage(path)) continue;
    const html = archive.readText(path);
    if (html === null) continue;
    const { heading, paragraphs } = extractContent(html);
    if (paragraphs.length > 0) sections.push({ title: toc.get(path) ?? heading, paragraphs });
  }

  const { title, author, language } = pkg;
  return { title, author, language, cover: readCover(archive, pkg), sections };
}

function readPackage(archive: Archive): Package {
  const container = parseXml(archive.readText('META-INF/container.xml'));
  const declared = container?.container?.rootfiles?.rootfile?.[0]?.['@full-path'];
  const opfPath = declared ?? archive.names.find((name) => /\.opf$/i.test(name));
  const root = opfPath && parseXml(archive.readText(opfPath))?.package;
  if (!root) throw new EpubError('invalid', 'Not a valid EPUB: the package document is missing or unreadable');

  const metadata = root.metadata || {};
  const items: ManifestItem[] = (root.manifest?.item ?? [])
    .filter((item: any) => item['@href'])
    .map((item: any) => ({
      id: item['@id'] ?? '',
      path: resolveHref(opfPath, item['@href']).path,
      mediaType: item['@media-type'] ?? '',
      properties: (item['@properties'] ?? '').split(/\s+/),
    }));
  const byId = new Map(items.map((item) => [item.id, item]));

  const itemrefs: any[] = root.spine?.itemref ?? [];
  const linear = itemrefs.filter((ref) => ref['@linear'] !== 'no');
  const spine = (linear.length > 0 ? linear : itemrefs).flatMap((ref) => byId.get(ref['@idref']) ?? []);

  const coverRef = (metadata.meta ?? []).find((meta: any) => meta['@name'] === 'cover')?.['@content'];
  return {
    title: firstText(metadata.title),
    author: firstText(metadata.creator),
    language: firstText(metadata.language),
    items,
    spine,
    ncx: byId.get(root.spine?.['@toc']) ?? items.find((item) => item.mediaType === 'application/x-dtbncx+xml'),
    coverItem: coverRef
      ? (byId.get(coverRef) ?? items.find((item) => item.path === resolveHref(opfPath, coverRef).path))
      : undefined,
    guide: (root.guide?.reference ?? [])
      .filter((ref: any) => ref['@href'])
      .map((ref: any) => ({ type: ref['@type'] ?? '', ...resolveHref(opfPath, ref['@href']) })),
  };
}

function parseXml(source: string | null): any {
  if (source === null) return null;
  try {
    return xml.parse(source);
  } catch {
    return null;
  }
}

function firstText(nodes: any[] | undefined): string | null {
  for (const node of nodes ?? []) {
    const text = cleanText(textOf(node));
    if (text) return text;
  }
  return null;
}

/** fast-xml-parser yields a string for bare text and an object when there are attributes. */
function textOf(node: any): string {
  return typeof node === 'string' ? node : (node?.['#text'] ?? '');
}

/** encryption.xml also lists obfuscated fonts, which are harmless; encrypted text is not. */
function assertReadable(archive: Archive, spine: ManifestItem[]): void {
  const encrypted: any[] = parseXml(archive.readText('META-INF/encryption.xml'))?.encryption?.EncryptedData ?? [];
  const paths = new Set(
    encrypted.map((data) => resolveHref('', data?.CipherData?.CipherReference?.['@URI'] ?? '').path),
  );
  if (spine.some((item) => paths.has(item.path))) {
    throw new EpubError('drm', 'This book is protected by DRM and cannot be opened');
  }
}

/**
 * Both TOC readers map a document path to its title. When several entries point into
 * one document, the entry for the document itself wins, then the first one.
 */
class TocTitles {
  readonly titles = new Map<string, string>();
  private readonly whole = new Set<string>();

  constructor(private readonly tocPath: string) {}

  add(href: string, label: string): void {
    const title = cleanText(label);
    if (!title || !href) return;
    const { path, fragment } = resolveHref(this.tocPath, href);
    if (!this.titles.has(path) || (!fragment && !this.whole.has(path))) this.titles.set(path, title);
    if (!fragment) this.whole.add(path);
  }
}

function readNcx(archive: Archive, path: string): Map<string, string> {
  const toc = new TocTitles(path);
  const walk = (points: any[] | undefined) => {
    for (const point of points ?? []) {
      toc.add(point?.content?.['@src'] ?? '', textOf(point?.navLabel?.text));
      walk(point?.navPoint);
    }
  };
  walk(parseXml(archive.readText(path))?.ncx?.navMap?.navPoint);
  return toc.titles;
}

/** Read as HTML: labels mix text and inline tags, whose order fast-xml-parser discards. */
function readNav(archive: Archive, path: string): Map<string, string> {
  const toc = new TocTitles(path);
  let inToc = false;
  let href: string | null = null;
  let label = '';
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (name === 'nav') inToc = /\b(doc-)?toc\b/.test(`${attrs['epub:type'] ?? ''} ${attrs.role ?? ''}`);
        else if (name === 'a' && inToc) {
          href = attrs.href ?? null;
          label = '';
        }
      },
      ontext(text) {
        label += text;
      },
      onclosetag(name) {
        if (name === 'nav') inToc = false;
        else if (name === 'a' && href) {
          toc.add(href, label);
          href = null;
        }
      },
    },
    { recognizeSelfClosing: true },
  );
  parser.end(archive.readText(path) ?? '');
  return toc.titles;
}

function readCover(archive: Archive, pkg: Package): ParsedEpub['cover'] {
  const load = (path: string, declaredType?: string) => {
    const mediaType = declaredType?.startsWith('image/') ? declaredType : imageType(path);
    // React Native cannot display SVG images.
    if (!mediaType || mediaType === 'image/svg+xml') return null;
    const bytes = archive.read(path);
    return bytes?.length ? { bytes, mediaType } : null;
  };
  const loadItem = (item: ManifestItem | undefined) => (item ? load(item.path, item.mediaType) : null);
  const loadFromPage = (path: string | undefined, imageOnly = false) => {
    const html = path && !imageType(path) ? archive.readText(path) : null;
    if (!path || html === null) return null;
    const { firstImage, paragraphs } = extractContent(html);
    return firstImage && !(imageOnly && paragraphs.length > 0) ? load(resolveHref(path, firstImage).path) : null;
  };

  return (
    loadItem(pkg.items.find((item) => item.properties.includes('cover-image'))) ??
    loadItem(pkg.coverItem) ??
    loadFromPage(pkg.coverItem?.path) ??
    loadFromPage(pkg.guide.find((ref) => ref.type === 'cover')?.path) ??
    loadItem(
      pkg.items.find(
        (item) => item.mediaType.startsWith('image/') && /cover|cubierta|portada/i.test(`${item.id} ${item.path.split('/').pop()}`),
      ),
    ) ??
    loadFromPage(pkg.spine[0]?.path, true)
  );
}

function imageType(path: string): string | null {
  const extension = /\.(jpe?g|png|gif|webp|svg)$/i.exec(path)?.[1].toLowerCase();
  if (!extension) return null;
  return `image/${{ jpg: 'jpeg', svg: 'svg+xml' }[extension] ?? extension}`;
}
