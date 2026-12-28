// One session per browser tab, identified by a key the tab generates. Everything a tab
// connects or runs is reachable only with its key, and is dropped when the tab stops polling.
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'crypto';
import type { ToolSchema } from '../shared/types.js';

export const SESSION_TTL_MS = 2 * 60 * 1000;
const MAX_SESSIONS = 500;
const KEY_PATTERN = /^mcpr_[0-9a-f]{64}$/;

export interface Job {
  id: string;
  method: string;
  params: unknown;
  finish: (outcome: { result?: unknown; error?: string }) => void;
}

export interface Session {
  serverUrls: string[];
  catalogs: Map<string, ToolSchema[]>;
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
export function openSession(request: FastifyRequest, serverUrls: string[]): 'ok' | 'bad-key' | 'full' {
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
  session.lastSeen = Date.now();
  return 'ok';
}

/** Tools of the enabled servers, first one wins on duplicate names */
export function enabledTools(session: Session): ToolSchema[] {
  const byName = new Map<string, ToolSchema>();
  for (const url of session.serverUrls) {
    for (const tool of session.catalogs.get(url) ?? []) {
      if (!byName.has(tool.name)) byName.set(tool.name, tool);
    }
  }
  return [...byName.values()];
}
