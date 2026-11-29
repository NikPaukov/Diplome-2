import { type LookupAddress, lookup as dnsLookup } from 'node:dns';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { SourceError, htmlText, normalizeText, pdfText } from './text';

/** Limits of fetching one approved page. `lookup` and `allowed` are test seams (a local server lives on loopback). */
export const pageFetch = {
  timeoutMs: 15_000, // whole fetch, all redirect hops and the body included
  maxBytes: 10 * 2 ** 20, // after decompression
  maxRedirects: 5,
  lookup: dnsLookup,
  allowed: new BlockList(),
};

// Everything that is not a public unicast address: loopback, private, CGNAT, link-local (incl. cloud metadata
// 169.254.169.254 and fd00:ec2::254), multicast, reserved, documentation, and IPv6 forms that embed an IPv4 address.
const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64],
  ['2001::', 32], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
] as const) blocked.addSubnet(net, prefix, 'ipv6');

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return true;
  const type = family === 6 ? 'ipv6' : 'ipv4';
  return !pageFetch.allowed.check(address, type) && blocked.check(address, type);
}

/**
 * Resolves once and hands the socket exactly the addresses it validated, so a second DNS answer (rebinding)
 * never reaches the connection. Any blocked address in the answer refuses the host.
 */
function safeLookup(hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) {
  pageFetch.lookup(hostname, { all: true }, (err, addresses: LookupAddress[]) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some((a) => isBlockedAddress(a.address))) {
      return callback(new SourceError('BLOCKED_ADDRESS', `${hostname} resolves to a non-public address`));
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
}

const TYPES = new Set(['text/html', 'application/xhtml+xml', 'text/plain', 'application/pdf']);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

type Page = { type: string; charset?: string; body: Buffer; url: string };

/** GET with SSRF protection on every hop, a deadline, a size cap and a content-type check. */
export async function fetchPage(url: string): Promise<Page> {
  const signal = AbortSignal.timeout(pageFetch.timeoutMs);
  let current = url;
  try {
    for (let hop = 0; ; hop++) {
      const res = await get(current, signal);
      const status = res.statusCode ?? 0;
      if (REDIRECTS.has(status) && res.headers.location) {
        res.destroy();
        if (hop >= pageFetch.maxRedirects) throw new SourceError('TOO_MANY_REDIRECTS');
        current = new URL(res.headers.location, current).href;
        continue;
      }
      if (status < 200 || status >= 300) {
        res.destroy();
        throw new SourceError('HTTP_ERROR', `HTTP ${status}`);
      }
      const [type, ...params] = (res.headers['content-type'] ?? '').split(';').map((s) => s.trim().toLowerCase());
      if (!TYPES.has(type)) {
        res.destroy();
        throw new SourceError('UNSUPPORTED_TYPE', `Content type "${type}"`);
      }
      if (Number(res.headers['content-length']) > pageFetch.maxBytes) {
        res.destroy();
        throw new SourceError('TOO_LARGE');
      }
      const charset = params.find((p) => p.startsWith('charset='))?.slice(8).replace(/"/g, '');
      return { type, charset, body: await readBody(res), url: current };
    }
  } catch (err) {
    if (err instanceof SourceError) throw err;
    if (signal.aborted) throw new SourceError('TIMEOUT');
    throw new SourceError('UNREACHABLE', err instanceof Error ? err.message : String(err));
  }
}

function get(href: string, signal: AbortSignal): Promise<IncomingMessage> {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    throw new SourceError('BAD_URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SourceError('BAD_URL');
  // Node skips `lookup` for IP literals, so they are checked here.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && isBlockedAddress(host)) throw new SourceError('BLOCKED_ADDRESS', `${host} is not a public address`);
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.get(url, {
      signal,
      agent: false,
      lookup: safeLookup as never,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StezhkaBot/1.0)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,application/pdf;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
      },
    }, resolve);
    req.on('error', reject);
  });
}

/** Decompressed body; stops reading at `maxBytes` (also guards against decompression bombs). */
async function readBody(res: IncomingMessage): Promise<Buffer> {
  const encoding = res.headers['content-encoding'];
  const decoder =
    encoding === 'gzip' ? zlib.createGunzip() :
    encoding === 'deflate' ? zlib.createInflate() :
    encoding === 'br' ? zlib.createBrotliDecompress() : undefined;
  const stream: Readable = decoder ? res.pipe(decoder) : res;
  res.on('error', (err) => decoder?.destroy(err));
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const part of stream) {
      size += part.length;
      if (size > pageFetch.maxBytes) throw new SourceError('TOO_LARGE');
      parts.push(part);
    }
  } finally {
    res.destroy();
  }
  return Buffer.concat(parts);
}

/** Readable text of a web source: HTML main content, plain text or a PDF's text layer. */
export async function pageText(url: string): Promise<string> {
  const page = await fetchPage(url);
  if (page.type === 'application/pdf') return pdfText(page.body);
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(page.charset ?? 'utf-8');
  } catch {
    decoder = new TextDecoder('utf-8');
  }
  const text = decoder.decode(page.body);
  return page.type === 'text/plain' ? normalizeText(text) : htmlText(text).text;
}
