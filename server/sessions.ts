// One session per browser tab, identified by a key the tab generates. Everything a tab
// connects or runs is reachable only with its key, and is dropped when the tab stops polling.
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'crypto';
import type { ToolSchema } from '../shared/types.js';

export const SESSION_TTL_MS = 2 * 60 * 1000;
const MAX_SESSIONS = 500;
// Everything held in memory is bounded, so no visitor can push the server past its memory limit
export const MAX_SERVERS = 30;
export const MAX_URL_LENGTH = 2048;
export const MAX_CATALOG_BYTES = 1024 * 1024; // one server's tool list, and all of one tab's
const MAX_CATALOG_BYTES_TOTAL = 32 * 1024 * 1024;
const MAX_JOBS_PER_SESSION = 20;
const MAX_JOB_BYTES_TOTAL = 8 * 1024 * 1024;
const KEY_PATTERN = /^mcpr_[0-9a-f]{64}$/;

export interface Job {
  id: string;
  method: string;
  params: unknown;
  bytes: number;
  finish: (outcome: { result?: unknown; error?: string }) => void;
}

export interface Session {
  serverUrls: string[];
  catalogs: Map<string, { tools: ToolSchema[]; bytes: number }>;
  pending: Job[];
  claimed: Map<string, Job>;
  waiters: Array<() => void>;
  lastSeen: number;
}

// Keyed by hash so the keys themselves aren't kept
const sessions = new Map<string, Session>();

function keyHash(request: FastifyRequest): string | null {
  const match = /^Bearer (\S+)$/i.exec(request.headers.authorization || '');
  if (!match || !KEY_PATTERN.test(match[1])) return null;
  return createHash('sha256').update(match[1]).digest('hex');
}

function sweep() {
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const [hash, session] of sessions) {
    if (session.lastSeen < cutoff) sessions.delete(hash);
  }
}
setInterval(sweep, 30_000).unref();

export function findSession(request: FastifyRequest): Session | null {
  const hash = keyHash(request);
  const session = hash ? sessions.get(hash) : undefined;
  return session && session.lastSeen >= Date.now() - SESSION_TTL_MS ? session : null;
}

/** Sends a 401 and returns null when the key has no live session */
export function requireSession(request: FastifyRequest, reply: FastifyReply): Session | null {
  const session = findSession(request);
  if (!session) reply.status(401).send({ error: 'Unknown or expired key. Keep the MCPRelay tab open.' });
  return session;
}

/** Creates the session for this key, or updates its enabled servers */
export function openSession(request: FastifyRequest, serverUrls: string[], keepUrls?: string[]): 'ok' | 'bad-key' | 'full' {
  const hash = keyHash(request);
  if (!hash) return 'bad-key';
  let session = sessions.get(hash);
  if (!session) {
    sweep();
    if (sessions.size >= MAX_SESSIONS) return 'full';
    session = { serverUrls: [], catalogs: new Map(), pending: [], claimed: new Map(), waiters: [], lastSeen: 0 };
    sessions.set(hash, session);
  }
  session.serverUrls = serverUrls;
  // Forget servers the tab has removed. Disabled ones are kept, so re-enabling needs no reconnect.
  if (keepUrls) {
    const keep = new Set([...serverUrls, ...keepUrls]);
    for (const url of session.catalogs.keys()) {
      if (!keep.has(url)) session.catalogs.delete(url);
    }
  }
  session.lastSeen = Date.now();
  return 'ok';
}

/** Tools of the enabled servers, first one wins on duplicate names */
export function enabledTools(session: Session): ToolSchema[] {
  const byName = new Map<string, ToolSchema>();
  for (const url of session.serverUrls) {
    for (const tool of session.catalogs.get(url)?.tools ?? []) {
      if (!byName.has(tool.name)) byName.set(tool.name, tool);
    }
  }
  return [...byName.values()];
}

const sum = <T>(items: Iterable<T>, size: (item: T) => number) => {
  let total = 0;
  for (const item of items) total += size(item);
  return total;
};
const catalogBytes = (session: Session) => sum(session.catalogs.values(), c => c.bytes);
const jobBytes = (session: Session) => sum(session.pending, j => j.bytes) + sum(session.claimed.values(), j => j.bytes);

/** Keeps a server's tool list, or returns why there is no room for it */
export function storeCatalog(session: Session, url: string, tools: ToolSchema[]): string | null {
  const bytes = Buffer.byteLength(JSON.stringify(tools));
  const replaced = session.catalogs.get(url)?.bytes ?? 0;
  if (!session.catalogs.has(url) && session.catalogs.size >= MAX_SERVERS) return `Limit of ${MAX_SERVERS} servers per tab reached`;
  if (catalogBytes(session) - replaced + bytes > MAX_CATALOG_BYTES) return 'This tab\'s connected tool lists exceed 1 MB. Remove a server first.';
  if (sum(sessions.values(), catalogBytes) - replaced + bytes > MAX_CATALOG_BYTES_TOTAL) return 'The server is full. Try again in a few minutes.';
  session.catalogs.set(url, { tools, bytes });
  return null;
}

export function canQueueJob(session: Session, bytes: number): boolean {
  return session.pending.length + session.claimed.size < MAX_JOBS_PER_SESSION
    && sum(sessions.values(), jobBytes) + bytes <= MAX_JOB_BYTES_TOTAL;
}
