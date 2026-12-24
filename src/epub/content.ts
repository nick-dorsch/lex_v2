import { Parser } from 'htmlparser2';

export interface DocumentContent {
  /** Text of the first h1-h6. */
  heading: string | null;
  paragraphs: string[];
  /** Raw src/href of the first image, for cover detection. */
  firstImage: string | null;
}

type Attributes = Record<string, string>;

const BLOCKS = new Set(
  ('address article aside blockquote body caption center dd div dl dt figcaption figure footer form ' +
    'h1 h2 h3 h4 h5 h6 header hr li main ol p pre section table tbody td tfoot th thead tr ul').split(' '),
);
const SKIPPED = new Set(
  'audio head iframe math nav noscript object rp rt script style svg template title video'.split(' '),
);
const HEADING = /^h[1-6]$/;

/** Reference marks, page/line numbers and Project Gutenberg boilerplate: not part of the prose. */
function isApparatus(name: string, attrs: Attributes): boolean {
  const semantics = `${attrs['epub:type'] ?? ''} ${attrs.role ?? ''}`;
  if (/\b(noteref|pagebreak)\b/.test(semantics)) return true;
  if (name === 'aside' && /\b(footnote|endnote|rearnote)\b/.test(semantics)) return true;
  if (/(^|\s)(x-ebookmaker-pageno|pagenum|pageno|linenum)(\s|$)/.test(attrs.class ?? '')) return true;
  return /^pg-(header|footer)$/.test(attrs.id ?? '');
}

/**
 * Streams (X)HTML into paragraphs: every block boundary flushes the text collected
 * so far, which copes with text mixed between blocks and with unclosed tags.
 */
export function extractContent(html: string): DocumentContent {
  const paragraphs: string[] = [];
  let heading: string | null = null;
  let firstImage: string | null = null;
  let buffer = '';
  let skipDepth = 0;
  let inHeading = false;
  // Outermost open <a>/<sup>, tracked to drop footnote marks: <sup><a href>1</a></sup>, <a href>[1]</a>.
  let ref = { depth: 0, start: 0, linked: false, raised: false };

  const flush = () => {
    // <br> is a soft line break (verse, hard-wrapped prose); two in a row separate paragraphs.
    const parts = inHeading ? [buffer] : buffer.split(/\n\s*\n/);
    buffer = '';
    ref.start = 0;
    for (const part of parts) {
      const text = cleanText(part);
      if (!text) continue;
      if (inHeading) heading ??= text;
      if (!isNoise(text)) paragraphs.push(text);
    }
  };

  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (name === 'img' || name === 'image') {
          firstImage ??= attrs.src ?? attrs['xlink:href'] ?? attrs.href ?? null;
        }
        if (skipDepth > 0 || SKIPPED.has(name) || isApparatus(name, attrs)) {
          skipDepth++;
          return;
        }
        if (name === 'br') buffer += '\n';
        // Illuminated initials are images whose alt text is the letter itself.
        else if (name === 'img' && /^\p{L}$/u.test(attrs.alt ?? '')) buffer += attrs.alt;
        else if (BLOCKS.has(name)) {
          flush();
          inHeading = HEADING.test(name);
        } else if (name === 'a' || name === 'sup') {
          if (ref.depth === 0) ref = { depth: 0, start: buffer.length, linked: false, raised: false };
          ref.depth++;
          if (name === 'sup') ref.raised = true;
          else if (attrs.href) ref.linked = true;
        }
      },
      onclosetag(name) {
        if (skipDepth > 0) {
          skipDepth--;
        } else if (BLOCKS.has(name)) {
          flush();
          if (HEADING.test(name)) inHeading = false;
        } else if ((name === 'a' || name === 'sup') && --ref.depth === 0 && ref.linked) {
          const mark = buffer.slice(ref.start).trim();
          if (/^(\[\d+\]|\[?\*+\]?)$/.test(mark) || (ref.raised && /^\(?\d+\)?$/.test(mark))) {
            buffer = buffer.slice(0, ref.start);
          }
        }
      },
      ontext(text) {
        if (skipDepth === 0) buffer += text.replace(/[\r\n]/g, ' ');
      },
      onend: flush,
    },
    // XHTML allows <a id="x"/> and <title/>, which plain HTML rules would leave open.
    { recognizeSelfClosing: true },
  );
  parser.end(html);

  return { heading, paragraphs: joinDropCaps(paragraphs), firstImage };
}

/** Soft hyphens and zero-width characters would break words apart when tokenised. */
export function cleanText(text: string): string {
  return repairMojibake(text.replace(/[\u00AD\u200B\u2060\uFEFF]/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
    // Older Project Gutenberg conversions mark bold text and headings as #like this#.
    .replace(/^#(.+)#$/, '$1')
    .normalize('NFC');
}

/** Scene-break ornaments, bare ISBNs and stray CSS. `—¿…?` is kept: it is dialogue. */
function isNoise(text: string): boolean {
  return (
    !/[\p{L}\p{N}?!…]|\.\.\./u.test(text) ||
    /^\d{10,13}(-\d+)?$/.test(text) ||
    text.startsWith('@page') ||
    /^[.#]?[\w-]+\s*\{.*\}$/.test(text)
  );
}

/** `<div>E</div><p>n un lugar...</p>` -> "En un lugar..." */
function joinDropCaps(paragraphs: string[]): string[] {
  const joined: string[] = [];
  for (const text of paragraphs) {
    const previous = joined[joined.length - 1];
    if (previous && /^\p{Lu}$/u.test(previous) && /^\p{Ll}/u.test(text)) {
      joined[joined.length - 1] = previous + text;
    } else {
      joined.push(text);
    }
  }
  return joined;
}

// Windows-1252 code points for bytes 0x80-0x9F; 0 marks the unassigned ones.
const CP1252 = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
];

export function decodeCp1252(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    const codes = Array.from(bytes.subarray(i, i + 8192), (b) => (b >= 0x80 && b < 0xa0 && CP1252[b - 0x80]) || b);
    parts.push(String.fromCharCode(...codes));
  }
  return parts.join('');
}

/** Undoes UTF-8 that was once decoded as Windows-1252 ("corazÃ³n" -> "corazón"). */
function repairMojibake(text: string): string {
  if (!/[ÃÂ][\u0080-\u00BF\u0152-\u2122]|â€/.test(text)) return text;
  let escaped = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const byte = code < 0x100 ? code : 0x80 + CP1252.indexOf(code);
    if (byte < 0x80 && code >= 0x100) return text; // not in Windows-1252, so not mojibake
    escaped += '%' + byte.toString(16).padStart(2, '0');
  }
  try {
    return decodeURIComponent(escaped);
  } catch {
    return text;
  }
}
