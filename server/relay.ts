import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'crypto';
import { canQueueJob, enabledTools, openSession, requireSession, MAX_SERVERS, MAX_URL_LENGTH, type Job } from './sessions.js';

const CALL_TIMEOUT_MS = 30_000;
const POLL_WAIT_MS = 25_000;
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

// Browser-based MCP clients may call from any origin: the bearer key is what protects a session
function allowAnyOrigin(reply: FastifyReply) {
  reply.header('Access-Control-Allow-Origin', '*');
  reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id');
  reply.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
}

export function registerRelayRoutes(app: FastifyInstance) {
  // The tab opens its session and keeps the enabled server list current
  app.post('/api/session', async (request, reply) => {
    const { serverUrls, keepUrls } = (request.body ?? {}) as { serverUrls?: unknown; keepUrls?: unknown };
    const isUrlList = (list: unknown, max: number): list is string[] =>
      Array.isArray(list) && list.length <= max && list.every(u => typeof u === 'string' && u.length <= MAX_URL_LENGTH);
    if (!isUrlList(serverUrls, MAX_SERVERS)) {
      return reply.status(400).send({ error: `serverUrls must be a list of up to ${MAX_SERVERS} URLs` });
    }
    const outcome = openSession(request, serverUrls, isUrlList(keepUrls, 200) ? keepUrls : undefined);
    if (outcome === 'bad-key') return reply.status(401).send({ error: 'Malformed key' });
    if (outcome === 'full') return reply.status(503).send({ error: 'Too many open sessions' });
    return reply.send({ ok: true });
  });

  app.options('/relay/mcp', async (_request, reply) => {
    allowAnyOrigin(reply);
    return reply.status(204).send();
  });

  // No server-initiated stream, which the MCP spec signals with 405
  app.get('/relay/mcp', async (_request, reply) => {
    allowAnyOrigin(reply);
    return reply.status(405).header('Allow', 'POST').send({ error: 'Use POST' });
  });

  // MCP endpoint: agents send requests here with the tab's key
  app.post('/relay/mcp', async (request: FastifyRequest, reply) => {
    allowAnyOrigin(reply);
    const session = requireSession(request, reply);
    if (!session) return reply;

    const body = (request.body ?? {}) as { id?: number | string; method?: string; params?: any };
    const answer = (payload: Record<string, unknown>) => reply.send({ jsonrpc: '2.0', id: body.id, ...payload });

    if (typeof body.method !== 'string') {
      return reply.status(400).send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } });
    }
    if (body.id === undefined) return reply.status(202).send();

    if (body.method === 'initialize') {
      const requested = body.params?.protocolVersion;
      return answer({
        result: {
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'mcprelay', version: '0.1.0' },
        },
      });
    }

    if (body.method === 'ping') return answer({ result: {} });

    if (body.method === 'tools/list') {
      const tools = enabledTools(session).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
      return answer({ result: { tools } });
    }

    if (body.method === 'tools/call') {
      const name = body.params?.name;
      if (!enabledTools(session).some(t => t.name === name)) {
        return answer({ error: { code: -32602, message: `Unknown tool: ${name}` } });
      }
      const bytes = Buffer.byteLength(JSON.stringify(body.params));
      if (!canQueueJob(session, bytes)) {
        return answer({ error: { code: -32000, message: 'Too many tool calls in progress. Try again shortly.' } });
      }
      const outcome = await new Promise<{ result?: unknown; error?: string }>(resolve => {
        const job: Job = {
          id: randomUUID(),
          method: body.method!,
          params: body.params,
          bytes,
          finish: value => {
            clearTimeout(timer);
            session.claimed.delete(job.id);
            session.pending = session.pending.filter(j => j !== job);
            resolve(value);
          },
        };
        const timer = setTimeout(
          () => job.finish({ error: 'No response from the MCPRelay tab. Check that it is still open.' }),
          CALL_TIMEOUT_MS,
        );
        session.pending.push(job);
        session.waiters.shift()?.();
      });
      return outcome.error === undefined
        ? answer({ result: outcome.result ?? null })
        : answer({ error: { code: -32000, message: outcome.error } });
    }

    return answer({ error: { code: -32601, message: `Unknown method: ${body.method}` } });
  });

  // The tab long-polls for work, so it doesn't depend on timers a background tab throttles
  app.get('/relay/poll', async (request, reply) => {
    const session = requireSession(request, reply);
    if (!session) return reply;
    session.lastSeen = Date.now();

    let closed = false;
    if (session.pending.length === 0) {
      await new Promise<void>(resolve => {
        const wake = () => {
          clearTimeout(timer);
          session.waiters = session.waiters.filter(w => w !== wake);
          resolve();
        };
        const timer = setTimeout(wake, POLL_WAIT_MS);
        reply.raw.once('close', () => { closed = true; wake(); });
        session.waiters.push(wake);
      });
    }
    session.lastSeen = Date.now();

    // Don't hand a job to a connection that has gone away
    const job = closed ? undefined : session.pending.shift();
    if (!job) return reply.send({ job: null });
    session.claimed.set(job.id, job);
    return reply.send({ job: { id: job.id, method: job.method, params: job.params } });
  });

  app.post('/relay/result/:jobId', async (request, reply) => {
    const session = requireSession(request, reply);
    if (!session) return reply;
    const { jobId } = request.params as { jobId: string };
    const { result, error } = (request.body ?? {}) as { result?: unknown; error?: string };
    session.claimed.get(jobId)?.finish(error ? { error } : { result });
    return reply.send({ ok: true });
  });
}
