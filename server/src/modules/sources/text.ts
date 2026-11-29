import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { extractText, getDocumentProxy } from 'unpdf';

/** A source whose text cannot be obtained; `code` is stored on the source and translated by the UI (UC-3 alt. 5a). */
export class SourceError extends Error {
  constructor(
    public code: string,
    message: string = code,
  ) {
    super(message);
  }
}

/** Unifies line breaks and spaces; paragraphs stay separated by one blank line. */
export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\0/g, '')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Text layer of a PDF; a scan without one is refused with PDF_NO_TEXT. */
export async function pdfText(data: Uint8Array): Promise<string> {
  let pages: string[];
  try {
    const pdf = await getDocumentProxy(new Uint8Array(data), { verbosity: 0 });
    pages = (await extractText(pdf, { mergePages: false })).text;
  } catch {
    throw new SourceError('PDF_UNREADABLE', 'The PDF cannot be read (damaged or password-protected)');
  }
  const text = normalizeText(pages.join('\n\n'));
  if (!text) throw new SourceError('PDF_NO_TEXT', 'The PDF has no text layer (a scan?)');
  return text;
}

const BLOCK_END = /<\/(p|div|li|h[1-6]|pre|blockquote|tr|dd|dt|figcaption|section|article|table|ul|ol)>|<br\s*\/?>/gi;

/**
 * Main readable text of an HTML page: Mozilla Readability (the Firefox reader view) drops navigation, ads and
 * footers; block ends become paragraph breaks so chunking can respect them.
 */
export function htmlText(html: string): { title?: string; text: string } {
  const { document } = parseHTML(html);
  // Readability keeps these when they sit inside the article (e.g. styles of declarative shadow DOM templates).
  for (const el of document.querySelectorAll('script, style, noscript, template, svg, iframe')) el.remove();
  const article = new Readability(document as unknown as Document).parse();
  if (!article?.content) return { text: '' };
  const body = parseHTML(`<!doctype html><html><body>${article.content.replace(BLOCK_END, '$&\n\n')}</body></html>`).document.body;
  return { title: article.title ?? undefined, text: normalizeText(body.textContent ?? '') };
}

type Unit = { text: string; sep: string };
const SENTENCE_END = /(?<=[.!?…;:])\s+/;
const join = (units: Unit[]) => units.map((u, i) => (i ? u.sep + u.text : u.text)).join('');

/**
 * Splits text into chunks of at most `size` characters that overlap by up to `overlap` characters. Breaks fall on
 * paragraph, then sentence, then word boundaries; the overlap is made of whole trailing sentences when they fit.
 */
export function chunkText(text: string, size = 1000, overlap = 200): string[] {
  const units: Unit[] = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((paragraph) =>
      (paragraph.length <= size ? [paragraph] : paragraph.split(SENTENCE_END))
        .flatMap((sentence) => splitWords(sentence, size - overlap - 1)) // room for the overlap
        .map((piece, i) => ({ text: piece, sep: i ? ' ' : '\n\n' })),
    );
  const chunks: string[] = [];
  let current: Unit[] = [];
  for (const unit of units) {
    if (current.length && join([...current, unit]).length > size) {
      chunks.push(join(current));
      current = tail(current, overlap);
      if (join([...current, unit]).length > size) current = [];
    }
    current.push(unit);
  }
  if (current.length) chunks.push(join(current));
  return chunks;
}

/** Trailing units that fit into `overlap`; else the last unit's trailing sentences; else its last words. */
function tail(units: Unit[], overlap: number): Unit[] {
  const kept: Unit[] = [];
  for (let i = units.length - 1; i >= 0; i--) {
    if (join([units[i], ...kept]).length > overlap) break;
    kept.unshift(units[i]);
  }
  if (kept.length || !overlap) return kept;
  const last = units[units.length - 1].text;
  let text = '';
  for (const sentence of last.split(SENTENCE_END).reverse()) {
    const longer = text ? `${sentence} ${text}` : sentence;
    if (longer.length > overlap) break;
    text = longer;
  }
  if (!text) {
    const cut = last.slice(-overlap);
    text = cut.slice(cut.indexOf(' ') + 1);
  }
  return [{ text, sep: ' ' }];
}

/** A piece longer than `size` is cut at the last space before the limit (or hard when there is none). */
function splitWords(text: string, size: number): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > size) {
    const space = rest.lastIndexOf(' ', size);
    const end = space > 0 ? space : size;
    pieces.push(rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  if (rest) pieces.push(rest);
  return pieces;
}
