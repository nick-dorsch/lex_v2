import { readFileSync } from 'node:fs';
import path from 'node:path';

import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { LANGUAGES } from '@/core/language';
import { EpubError, parseEpub, segmentBook } from '.';
import { extractContent } from './content';

const fixture = (name: string) =>
  parseEpub(new Uint8Array(readFileSync(path.join(__dirname, '../../test/fixtures/epubs', name))));

const paragraphs = (body: string) => extractContent(`<html><head><title>T</title></head><body>${body}</body></html>`).paragraphs;

interface BookOptions {
  metadata?: string;
  manifest: string;
  spine: string;
  spineAttrs?: string;
  guide?: string;
  files: Record<string, string | Uint8Array>;
}

function book({ metadata = '', manifest, spine, spineAttrs = '', guide = '', files }: BookOptions) {
  const entries: Record<string, string | Uint8Array> = {
    'META-INF/container.xml':
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/pkg/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OEBPS/pkg/book.opf': `<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><opf:metadata>${metadata}</opf:metadata><opf:manifest>${manifest}</opf:manifest><opf:spine ${spineAttrs}>${spine}</opf:spine><opf:guide>${guide}</opf:guide></opf:package>`,
    ...files,
  };
  return zipSync(
    Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])),
  );
}

const item = (id: string, href: string, type = 'application/xhtml+xml', extra = '') =>
  `<opf:item id="${id}" href="${href}" media-type="${type}" ${extra}/>`;
const ref = (id: string, extra = '') => `<opf:itemref idref="${id}" ${extra}/>`;
const page = (body: string) => `<html><head><title>x</title></head><body>${body}</body></html>`;

describe('fixtures', () => {
  it('reads metadata and content', () => {
    expect(fixture('el_principito.epub')).toEqual({
      title: 'El Principito',
      author: 'Antoine de Saint-Exupéry',
      language: 'es',
      cover: null,
      sections: [{ title: 'Chapter 1', paragraphs: ['Chapter 1', 'Once upon a time...'] }],
    });
  });

  it('follows the spine and skips non-linear items', () => {
    const { sections } = fixture('multi_chapter.epub');
    expect(sections.map((s) => s.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
    expect(sections[2].paragraphs).toEqual(['Chapter 3', 'The end...']);
  });

  it('tolerates missing metadata', () => {
    expect(fixture('no_author.epub')).toMatchObject({ title: 'Unknown Author Book', author: null, language: 'fr' });
    expect(fixture('no_title.epub')).toMatchObject({ title: null, author: 'Anonymous' });
    // Despite its name this fixture declares a language.
    expect(fixture('no_language.epub')).toMatchObject({ title: 'Unknown Language Book', language: 'es' });
  });

  it('reads a real Project Gutenberg book', () => {
    const parsed = fixture('niebla.epub');
    expect(parsed).toMatchObject({ title: 'Niebla (Nivola)', author: 'Miguel de Unamuno', language: 'es' });
    expect(parsed.cover?.mediaType).toBe('image/jpeg');
    expect([...parsed.cover!.bytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect(parsed.sections.slice(1, 6).map((s) => s.title)).toEqual(['PRÓLOGO', 'POST-PRÓLOGO', 'I', 'II', 'III']);

    const sentences = segmentBook(parsed, LANGUAGES.es).sections.flatMap((s) => s.sentences.map((x) => x.text));
    expect(sentences.length).toBeGreaterThan(4000);
    expect(sentences.some((s) => /Project Gutenberg/i.test(s))).toBe(false);
    expect(sentences.every((s) => /[\p{L}\p{N}?!…]|\.\./u.test(s))).toBe(true);
    // Titles and initials must not leave stubs behind ("M. de U." is the preface's signature).
    expect(sentences.filter((s) => /(^|\s)(Sr|Sra|Dr|D|[A-Z])\.$/.test(s) && s.length < 15)).toEqual(['M. de U.']);
  });
});

describe('package handling', () => {
  const chapters = {
    'OEBPS/text/capítulo 1.xhtml': page('<h2>Encabezado</h2><p>Uno.</p>'),
    'OEBPS/text/c2.xhtml': page('<h2>Segundo</h2><p>Dos.</p>'),
    'OEBPS/text/c3.xhtml': page('<p>Tres.</p>'),
  };
  const manifest = item('c1', '../text/cap%C3%ADtulo%201.xhtml') + item('c2', '../text/c2.xhtml') + item('c3', '../text/c3.xhtml');
  const spine = ref('c1') + ref('c2') + ref('c3');

  it('titles sections from an EPUB3 nav, then headings, then null', () => {
    const bytes = book({
      metadata: '<dc:title id="t">Pan &amp; vino</dc:title><dc:creator>A</dc:creator><dc:creator>B</dc:creator>',
      manifest: manifest + item('nav', '../nav.xhtml', undefined, 'properties="nav"'),
      spine: ref('nav') + spine,
      files: {
        ...chapters,
        'OEBPS/nav.xhtml': page(
          `<h1>Índice</h1><nav epub:type="landmarks"><a href="text/c3.xhtml">Inicio</a></nav>
           <nav epub:type="toc"><ol><li><a href="text/cap%C3%ADtulo%201.xhtml#a">El <i>primer</i> día</a></li>
           <li><a href="text/cap%C3%ADtulo%201.xhtml#b">Más tarde</a></li></ol></nav>`,
        ),
      },
    });
    const parsed = parseEpub(bytes);
    expect(parsed).toMatchObject({ title: 'Pan & vino', author: 'A', language: null });
    expect(parsed.sections).toEqual([
      { title: 'El primer día', paragraphs: ['Encabezado', 'Uno.'] },
      { title: 'Segundo', paragraphs: ['Segundo', 'Dos.'] },
      { title: null, paragraphs: ['Tres.'] },
    ]);
  });

  it('titles sections from a nested NCX, preferring whole-document entries', () => {
    const point = (src: string, label: string, inner = '') =>
      `<navPoint><navLabel><text>${label}</text></navLabel><content src="${src}"/>${inner}</navPoint>`;
    const bytes = book({
      manifest: manifest + item('ncx', '../toc.ncx', 'application/x-dtbncx+xml'),
      spine,
      spineAttrs: 'toc="ncx"',
      files: {
        ...chapters,
        'OEBPS/toc.ncx': `<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd"><ncx><navMap>${point(
          'text/cap%C3%ADtulo%201.xhtml',
          'Parte I',
          point('text/c2.xhtml#x', 'Fragmento') + point('text/c2.xhtml', 'Entero'),
        )}</navMap></ncx>`,
      },
    });
    expect(parseEpub(bytes).sections.map((s) => s.title)).toEqual(['Parte I', 'Entero', null]);
  });

  it('skips image pages, contents pages and missing files', () => {
    const bytes = book({
      manifest: manifest + item('cov', 'cover.xhtml') + item('toc', 'toc.xhtml') + item('gone', 'gone.xhtml'),
      spine: ref('cov') + ref('toc') + ref('gone') + spine,
      guide: '<opf:reference type="toc" href="toc.xhtml"/>',
      files: {
        ...chapters,
        'OEBPS/pkg/cover.xhtml': page('<div><img src="../img/a.jpg" alt="Cubierta"/></div>'),
        'OEBPS/pkg/toc.xhtml': page('<p>Capítulo 1</p>'),
      },
    });
    expect(parseEpub(bytes).sections).toHaveLength(3);
  });

  describe('cover', () => {
    const image = new Uint8Array([1, 2, 3]);
    const cover = (options: Partial<BookOptions>) =>
      parseEpub(
        book({ manifest, spine, ...options, files: { ...chapters, 'OEBPS/img/a.jpg': image, ...options.files } }),
      ).cover;
    const expected = { bytes: image, mediaType: 'image/jpeg' };

    it('finds EPUB3 and EPUB2 declarations', () => {
      expect(cover({ manifest: manifest + item('i', '../img/a.jpg', 'image/jpeg', 'properties="cover-image"') })).toEqual(expected);
      const declared = manifest + item('i', '../img/a.jpg', 'image/jpeg');
      expect(cover({ manifest: declared, metadata: '<opf:meta name="cover" content="i"/>' })).toEqual(expected);
      expect(cover({ manifest: declared, metadata: '<opf:meta content="../img/a.jpg" name="cover"/>' })).toEqual(expected);
    });

    it('falls back to the cover page, then to nothing', () => {
      const svg = page('<svg><image xlink:href="../img/a.jpg"/></svg>');
      const options = { manifest: item('cov', 'cov.xhtml') + manifest, files: { 'OEBPS/pkg/cov.xhtml': svg } };
      expect(cover({ ...options, guide: '<opf:reference type="cover" href="cov.xhtml"/>' })).toEqual(expected);
      expect(cover({ ...options, spine: ref('cov') + spine })).toEqual(expected);
      expect(cover({})).toBeNull();
    });
  });

  it('rejects unreadable files', () => {
    expect(() => parseEpub(strToU8('not a zip'))).toThrow(EpubError);
    expect(() => parseEpub(zipSync({ 'a.txt': strToU8('hola') }))).toThrow(/package document/);
  });

  it('rejects encrypted text but not obfuscated fonts', () => {
    const encryption = (uri: string) => ({
      'META-INF/encryption.xml': `<encryption><enc:EncryptedData xmlns:enc="e"><enc:CipherData><enc:CipherReference URI="${uri}"/></enc:CipherData></enc:EncryptedData></encryption>`,
    });
    const open = (uri: string) => parseEpub(book({ manifest, spine, files: { ...chapters, ...encryption(uri) } }));
    expect(() => open('OEBPS/text/c2.xhtml')).toThrow(/DRM/);
    expect(open('OEBPS/fonts/a.otf').sections).toHaveLength(3);
  });

  it('decodes Windows-1252 and UTF-16 documents', () => {
    const html = page('<p>Él soñó “eso”.</p>');
    const cp1252 = Uint8Array.from(html, (c) => ({ '“': 0x93, '”': 0x94 })[c] ?? c.charCodeAt(0));
    const utf16 = new Uint8Array(Buffer.from('\uFEFF' + html, 'utf16le'));
    for (const bytes of [cp1252, utf16]) {
      const parsed = parseEpub(book({ manifest: item('a', 'a.html'), spine: ref('a'), files: { 'OEBPS/pkg/a.html': bytes } }));
      expect(parsed.sections[0].paragraphs).toEqual(['Él soñó “eso”.']);
    }
  });
});

describe('extractContent', () => {
  it('flattens inline tags, decodes entities and collapses whitespace', () => {
    expect(paragraphs('<p>El&nbsp;ni&ntilde;o\n  <b>muy</b> <i>al</i>to &#8212; &amp; <span>f</span>uerte</p>')).toEqual([
      'El niño muy alto — & fuerte',
    ]);
  });

  it('separates leaf blocks, including text mixed between them', () => {
    expect(
      paragraphs('<div>Uno<p>Dos</p>Tres<blockquote><p>Cuatro</p></blockquote></div><ul><li>Cinco</li><li>Seis</li></ul>'),
    ).toEqual(['Uno', 'Dos', 'Tres', 'Cuatro', 'Cinco', 'Seis']);
  });

  it('treats <br> as a space and a double <br> as a paragraph break', () => {
    expect(paragraphs('<p>no se trata<br/>\nde matar a nadie</p>')).toEqual(['no se trata de matar a nadie']);
    expect(paragraphs('<div>Uno.<br/> <br/>Dos.</div>')).toEqual(['Uno.', 'Dos.']);
    expect(paragraphs('<h1>Capítulo I<br/><br/>El viaje</h1>')).toEqual(['Capítulo I El viaje']);
  });

  it('survives XHTML self-closing tags and unclosed paragraphs', () => {
    expect(paragraphs('<script src="x"/><p><a id="p1"/>Uno<p>Dos')).toEqual(['Uno', 'Dos']);
  });

  it('drops scripts, styles, nav, page numbers and note references', () => {
    expect(
      paragraphs(
        `<style>p{}</style><script>x()</script><nav><a href="#">Ir</a></nav>
         <p>Una casa<sup><a href="#n1">1</a></sup> vieja<a href="#n2">[2]</a> y<a href="#n3"><sup>3</sup></a>
         <span epub:type="pagebreak">45</span>sola<a epub:type="noteref" href="#n4">4</a>.</p>
         <aside epub:type="footnote">Nota.</aside>`,
      ),
    ).toEqual(['Una casa vieja y sola.']);
  });

  it('keeps ordinary links, superscripts and numbers', () => {
    expect(paragraphs('<p>Ver <a href="#c">capítulo 3</a>, 1<sup>er</sup> piso, 5 m<sup>2</sup>, en <a href="#x">1936</a>.</p>')).toEqual([
      'Ver capítulo 3, 1er piso, 5 m2, en 1936.',
    ]);
  });

  it('restores drop caps', () => {
    expect(paragraphs('<p><span class="cap">E</span>n un lugar</p>')).toEqual(['En un lugar']);
    expect(paragraphs('<div>E</div><p>n un lugar</p>')).toEqual(['En un lugar']);
    expect(paragraphs('<p><img src="e.png" alt="E"/>n un lugar</p>')).toEqual(['En un lugar']);
  });

  it('drops ornaments and noise but not wordless dialogue', () => {
    expect(paragraphs('<p>* * *</p><p>9780156012195</p><p>@page { margin: 0 }</p><p>—¿…?</p><p>1</p>')).toEqual(['—¿…?', '1']);
  });

  it('repairs broken words and mojibake', () => {
    expect(paragraphs('<p>cora\u00ADzo\u0301n</p>')).toEqual(['corazón']);
    expect(paragraphs('<p>El corazÃ³n â€”dijo</p>')).toEqual(['El corazón —dijo']);
    expect(paragraphs('<p>À la carte, SÃO</p>')).toEqual(['À la carte, SÃO']);
  });
});

describe('segmentBook', () => {
  it('marks paragraph starts and drops empty sections', () => {
    const parsed = {
      title: null, author: null, language: 'es', cover: null,
      sections: [
        { title: 'I', paragraphs: ['Capítulo I', 'Llovía. El Sr. Ruiz dormía.'] },
        { title: 'II', paragraphs: [' '] },
      ],
    };
    expect(segmentBook(parsed, LANGUAGES.es)).toEqual({
      sections: [
        {
          title: 'I',
          sentences: [
            { text: 'Capítulo I', paragraphStart: true },
            { text: 'Llovía.', paragraphStart: true },
            { text: 'El Sr. Ruiz dormía.', paragraphStart: false },
          ],
        },
      ],
    });
  });
});
