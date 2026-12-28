// fetch() for user-supplied MCP URLs: public addresses only, checked at connect time
// (so DNS rebinding can't swap in a private one) and again on every redirect.
import http from 'http';
import https from 'https';
import dns from 'dns';
import { BlockList, isIP, type LookupFunction } from 'net';

const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) blocked.addSubnet(net, prefix, 'ipv4');
// ::/96 covers :: and ::1; 64:ff9b and 2002 embed IPv4 addresses.
for (const [net, prefix] of [
  ['::', 96], ['64:ff9b::', 96], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) blocked.addSubnet(net, prefix, 'ipv6');

export class BlockedUrlError extends Error {
  constructor() {
    super('Blocked URL: only public http(s) addresses are allowed');
  }
}

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return true;
  return blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export function assertAllowedUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError();
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedUrlError();
  // IP literals never reach the lookup hook, so check them here.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && isBlockedAddress(host)) throw new BlockedUrlError();
  return url;
}

const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 4);
    if (!addresses.length || addresses.some(a => isBlockedAddress(a.address))) {
      return callback(new BlockedUrlError(), '', 4);
    }
    if (options.all) return (callback as any)(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

interface Init {
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal;
}

function send(url: URL, { headers, body, signal }: Init): Promise<Response> {
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': String(Buffer.byteLength(body)) },
      lookup: guardedLookup,
      agent: false,
      signal: signal ?? AbortSignal.timeout(TIMEOUT_MS),
    }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) req.destroy(new Error('MCP response too large'));
        else chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (value !== undefined) responseHeaders.set(name, String(value));
        }
        const status = res.statusCode ?? 502;
        const empty = status === 204 || status === 205 || status === 304;
        resolve(new Response(empty ? null : Buffer.concat(chunks), { status, headers: responseHeaders }));
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

export async function safePost(rawUrl: string, init: Init): Promise<Response> {
  let url = assertAllowedUrl(rawUrl);
  let headers = init.headers;
  for (let hop = 0; ; hop++) {
    const response = await send(url, { ...init, headers });
    const location = response.headers.get('location');
    // Only 307/308 preserve the POST body.
    if ((response.status !== 307 && response.status !== 308) || !location) return response;
    if (hop >= MAX_REDIRECTS) throw new Error('Too many redirects');
    const next = assertAllowedUrl(new URL(location, url).href);
    if (next.origin !== url.origin) {
      const { Authorization: _dropped, ...rest } = headers;
      headers = rest;
    }
    url = next;
  }
}
