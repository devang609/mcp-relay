// fetch() for user-supplied MCP URLs: public addresses only, checked at connect time
// (so DNS rebinding can't swap in a private one) and again on every redirect.
import http from 'http';
import https from 'https';
import dns from 'dns';
import { BlockList, isIP, type LookupFunction } from 'net';

const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
// Responses are buffered whole, so the number in flight bounds the memory they take
const MAX_ACTIVE = 8;
const MAX_WAITING = 100;
const MAX_WAITING_BYTES = 8 * 1024 * 1024;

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

export class BusyError extends Error {
  constructor() {
    super('The server is busy. Try again shortly.');
  }
}

export class TimeoutError extends Error {
  constructor() {
    super(`MCP server timed out after ${TIMEOUT_MS / 1000}s`);
  }
}

let active = 0;
let waitingBytes = 0;
const waiting: Array<() => void> = [];

async function acquireSlot(bytes: number): Promise<void> {
  if (active < MAX_ACTIVE) {
    active++;
    return;
  }
  if (waiting.length >= MAX_WAITING || waitingBytes + bytes > MAX_WAITING_BYTES) throw new BusyError();
  waitingBytes += bytes;
  // The finishing request hands its slot straight over, so `active` stays the same
  await new Promise<void>(resolve => waiting.push(resolve));
  waitingBytes -= bytes;
}

function releaseSlot() {
  const next = waiting.shift();
  if (next) next();
  else active--;
}

export function outboundStats() {
  return { inflight: active, queued: waiting.length, maxInflight: MAX_ACTIVE };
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

// Not a fetch Response: that would copy the body again, and bodies can be several MB
export interface SafeResponse {
  ok: boolean;
  status: number;
  headers: Headers;
  body: Buffer;
  text(): Promise<string>;
  json(): Promise<any>;
}

interface Init {
  headers: Record<string, string>;
  body: string;
  maxBytes?: number;
}

function send(url: URL, { headers, body, maxBytes = MAX_BODY_BYTES }: Init, signal: AbortSignal): Promise<SafeResponse> {
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': String(Buffer.byteLength(body)) },
      lookup: guardedLookup,
      agent: false,
      signal,
    }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) req.destroy(new Error('MCP response too large'));
        else chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (value !== undefined) responseHeaders.set(name, String(value));
        }
        const status = res.statusCode ?? 502;
        const body = Buffer.concat(chunks);
        chunks.length = 0;
        resolve({
          ok: status >= 200 && status < 300,
          status,
          headers: responseHeaders,
          body,
          text: async () => body.toString(),
          json: async () => JSON.parse(body.toString()),
        });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

export async function safePost(rawUrl: string, init: Init): Promise<SafeResponse> {
  const url = assertAllowedUrl(rawUrl);
  await acquireSlot(Buffer.byteLength(init.body));
  // Starts once the request has a slot, and covers its redirects
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    return await follow(url, init, signal);
  } catch (err) {
    throw signal.aborted ? new TimeoutError() : err;
  } finally {
    releaseSlot();
  }
}

async function follow(url: URL, init: Init, signal: AbortSignal): Promise<SafeResponse> {
  let headers = init.headers;
  for (let hop = 0; ; hop++) {
    const response = await send(url, { ...init, headers }, signal);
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
