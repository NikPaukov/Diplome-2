import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BlockList } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fetchPage, isBlockedAddress, pageFetch, pageText } from '../src/modules/sources/fetch';
import { chunkText, htmlText, pdfText } from '../src/modules/sources/text';
import { makePdf } from './pdf';

const sentence = (i: number) => `Sentence number ${i} explains one more detail of recursion and its base case.`;
const ARTICLE = `<!doctype html><html><head><title>Recursion guide</title></head><body>
<nav><a href="/">Home</a> <a href="/about">About us</a> <a href="/shop">Shop</a></nav>
<article><h1>Recursion guide</h1><feedback-widget><template shadowrootmode="open"><style>.button{color:red}</style></template></feedback-widget><script>var tracking = 1;</script>
${Array.from({ length: 12 }, (_, i) => `<p>${sentence(i)} ${sentence(i + 100)}</p>`).join('\n')}
</article><footer>Copyright footer text, all rights reserved.</footer></body></html>`;

const requests: string[] = [];
const server = createServer((req, res) => {
  requests.push(req.url!);
  const send = (type: string, body: string | Buffer, headers = {}) => res.writeHead(200, { 'Content-Type': type, ...headers }).end(body);
  switch (req.url) {
    case '/article': return send('text/html; charset=utf-8', ARTICLE);
    case '/gzip': return send('text/html', gzipSync(ARTICLE), { 'Content-Encoding': 'gzip' });
    case '/cp1251': return send('text/plain; charset=windows-1251', Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xb3, 0xf2])); // «Привіт»
    case '/pdf': return send('application/pdf', makePdf(['A PDF page found on the web.']));
    case '/image': return send('image/png', Buffer.alloc(10));
    case '/big': return send('text/plain', 'x'.repeat(5000));
    case '/missing': return res.writeHead(404).end();
    case '/to-article': return res.writeHead(302, { Location: '/article' }).end();
    case '/loop': return res.writeHead(301, { Location: '/loop' }).end();
    case '/to-metadata': return res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' }).end();
    case '/to-internal': return res.writeHead(307, { Location: 'http://internal.test/' }).end();
    case '/hang': return; // never answers
  }
  res.writeHead(500).end();
});
let base: string;
let port: number;
const defaults = { ...pageFetch };

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
afterEach(() => Object.assign(pageFetch, defaults));

/** Lets the test server through, as production never does. */
function allowLoopback() {
  pageFetch.allowed = new BlockList();
  pageFetch.allowed.addAddress('127.0.0.1');
}
/** DNS answers per host name; anything else fails like NXDOMAIN. */
function fakeDns(answers: Record<string, string[] | (() => string[])>) {
  const calls: string[] = [];
  pageFetch.lookup = ((host: string, _opts: unknown, cb: (...args: unknown[]) => void) => {
    calls.push(host);
    const answer = answers[host];
    const list = typeof answer === 'function' ? answer() : answer;
    if (!list) return cb(Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' }));
    cb(null, list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
  }) as typeof pageFetch.lookup;
  return calls;
}
/** Length of the longest start of `b` that `a` ends with. */
const overlap = (a: string, b: string) => {
  for (let k = Math.min(a.length, b.length); k > 0; k--) if (a.endsWith(b.slice(0, k))) return k;
  return 0;
};
const failure = (p: Promise<unknown>) => p.then(() => 'no error', (e) => e.code);

describe('chunking', () => {
  it('keeps short text whole', () => {
    expect(chunkText('One short paragraph.')).toEqual(['One short paragraph.']);
  });

  it('cuts at sentence ends, stays under 1000 characters and overlaps by whole sentences up to 200', () => {
    const sentences = Array.from({ length: 60 }, (_, i) => sentence(i));
    const chunks = chunkText(sentences.join(' '));
    expect(chunks.length).toBeGreaterThan(4);
    for (const [i, chunk] of chunks.entries()) {
      expect(chunk.length).toBeLessThanOrEqual(1000);
      if (i < chunks.length - 1) expect(chunk.length).toBeGreaterThan(700);
      expect(chunk).toMatch(/\.$/);
    }
    for (let i = 1; i < chunks.length; i++) {
      const overlap = sentences.filter((s) => chunks[i - 1].includes(s) && chunks[i].includes(s)).join(' ');
      expect(overlap.length).toBeGreaterThan(0);
      expect(overlap.length).toBeLessThanOrEqual(200);
      expect(chunks[i].startsWith(overlap)).toBe(true);
      expect(chunks[i - 1].endsWith(overlap)).toBe(true);
    }
    for (const s of sentences) expect(chunks.some((c) => c.includes(s))).toBe(true);
  });

  it('prefers paragraph boundaries', () => {
    const paragraphs = Array.from({ length: 10 }, (_, i) => `${sentence(i)} ${sentence(i + 50)} ${sentence(i + 70)} ${sentence(i + 90)}`);
    const chunks = chunkText(paragraphs.join('\n\n'));
    expect(chunks.length).toBeGreaterThan(2);
    for (const [i, chunk] of chunks.entries()) {
      // whole paragraphs, after an overlap of whole trailing sentences of the previous paragraph
      const [first, ...rest] = chunk.split('\n\n');
      for (const part of rest) expect(paragraphs).toContain(part);
      if (i === 0) expect(paragraphs).toContain(first);
      else expect(overlap(chunks[i - 1], chunk)).toBe(first.length);
      if (i > 0) expect(first).toMatch(/^Sentence number \d+ .*\.$/);
    }
  });

  it('cuts text without punctuation at spaces and still overlaps', () => {
    const words = Array.from({ length: 600 }, (_, i) => `word${i}`).join(' ');
    const chunks = chunkText(words);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(1000);
      expect(chunk).toMatch(/^word\d+( word\d+)*$/);
    }
    const shared = overlap(chunks[0], chunks[1]);
    expect(shared).toBeGreaterThan(150);
    expect(shared).toBeLessThanOrEqual(200);
    expect(chunks[0][chunks[0].length - shared - 1]).toBe(' '); // starts at a word boundary
  });
});

describe('text extraction', () => {
  it('reads the text layer of a PDF', async () => {
    const text = await pdfText(makePdf(['Recursion is a function calling itself.', 'The base case stops it.']));
    expect(text).toBe('Recursion is a function calling itself.\nThe base case stops it.');
  });

  it('refuses a PDF without text and a broken one', async () => {
    expect(await failure(pdfText(makePdf([])))).toBe('PDF_NO_TEXT');
    expect(await failure(pdfText(Buffer.from('%PDF-1.4 garbage')))).toBe('PDF_UNREADABLE');
  });

  it('keeps the main text of a page and drops navigation and footer', () => {
    const { title, text } = htmlText(ARTICLE);
    expect(title).toBe('Recursion guide');
    expect(text).toContain(`${sentence(0)} ${sentence(100)}\n\n${sentence(1)}`);
    expect(text).not.toContain('About us');
    expect(text).not.toContain('Copyright');
    expect(text).not.toMatch(/color:red|tracking/);
  });
});

describe('page fetching', () => {
  it('fetches pages, follows redirects, decompresses and decodes the charset', async () => {
    allowLoopback();
    expect(await pageText(`${base}/article`)).toContain(sentence(5));
    expect(await pageText(`${base}/gzip`)).toContain(sentence(5));
    expect(await pageText(`${base}/cp1251`)).toBe('Привіт');
    expect(await pageText(`${base}/pdf`)).toBe('A PDF page found on the web.');
    expect((await fetchPage(`${base}/to-article`)).url).toBe(`${base}/article`);
  });

  it('reports why a page failed', async () => {
    allowLoopback();
    expect(await failure(fetchPage(`${base}/missing`))).toBe('HTTP_ERROR');
    expect(await failure(fetchPage(`${base}/image`))).toBe('UNSUPPORTED_TYPE');
    expect(await failure(fetchPage(`${base}/loop`))).toBe('TOO_MANY_REDIRECTS');
    pageFetch.maxBytes = 1000;
    expect(await failure(fetchPage(`${base}/big`))).toBe('TOO_LARGE');
    pageFetch.timeoutMs = 200;
    expect(await failure(fetchPage(`${base}/hang`))).toBe('TIMEOUT');
    expect(await failure(fetchPage(`http://127.0.0.1:1/`))).toBe('UNREACHABLE');
  });
});

describe('SSRF protection', () => {
  it('classifies addresses', () => {
    const blocked = [
      '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '100.64.0.1', '169.254.169.254', '0.0.0.0', '224.0.0.1',
      '255.255.255.255', '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', 'fe80::1', 'fc00::1',
      'fd00:ec2::254', 'ff02::1', '64:ff9b::a00:1', '2002:7f00:1::', 'not-an-ip',
    ];
    for (const ip of blocked) expect(isBlockedAddress(ip), ip).toBe(true);
    for (const ip of ['93.184.215.14', '8.8.8.8', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e']) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });

  it('refuses non-public IP literals and other schemes before connecting', async () => {
    requests.length = 0;
    const urls = [
      `http://127.0.0.1:${port}/article`, 'http://[::1]/', `http://[::ffff:127.0.0.1]:${port}/`, 'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/', 'http://100.64.0.1/', 'http://[fe80::1]/', 'http://[fd00:ec2::254]/', 'http://0.0.0.0/',
      `http://2130706433:${port}/`, `http://0x7f.1:${port}/`,
    ];
    for (const url of urls) expect(await failure(fetchPage(url)), url).toBe('BLOCKED_ADDRESS');
    for (const url of ['file:///etc/passwd', 'ftp://example.com/', 'gopher://x/', 'not a url']) {
      expect(await failure(fetchPage(url)), url).toBe('BAD_URL');
    }
    expect(requests).not.toContain('/article');
  });

  it('refuses host names that resolve to non-public addresses, even partly', async () => {
    fakeDns({ 'internal.test': ['10.0.0.5'], 'mixed.test': ['93.184.215.14', '192.168.0.10'], 'v6.test': ['::1'], 'mapped.test': ['::ffff:169.254.169.254'] });
    for (const host of ['internal.test', 'mixed.test', 'v6.test', 'mapped.test']) {
      expect(await failure(fetchPage(`http://${host}:${port}/article`)), host).toBe('BLOCKED_ADDRESS');
    }
    expect(await failure(fetchPage('http://nowhere.test/'))).toBe('UNREACHABLE');
  });

  it('re-checks every redirect hop', async () => {
    allowLoopback();
    fakeDns({ 'internal.test': ['10.0.0.5'] });
    expect(await failure(fetchPage(`${base}/to-metadata`))).toBe('BLOCKED_ADDRESS');
    expect(await failure(fetchPage(`${base}/to-internal`))).toBe('BLOCKED_ADDRESS');
  });

  it('connects to the address it validated, so a second DNS answer cannot rebind the host', async () => {
    allowLoopback();
    let answers = 0;
    const calls = fakeDns({ 'rebind.test': () => (answers++ === 0 ? ['127.0.0.1'] : ['10.0.0.1']) });
    requests.length = 0;
    const page = await fetchPage(`http://rebind.test:${port}/article`);
    expect(page.body.toString()).toContain(sentence(5));
    expect(calls).toEqual(['rebind.test']); // resolved once; the socket used that answer
    expect(requests).toEqual(['/article']);
    // A redirect is a new hop: resolved and checked again, now answering a private address.
    expect(await failure(fetchPage(`http://rebind.test:${port}/to-article`))).toBe('BLOCKED_ADDRESS');
  });
});
