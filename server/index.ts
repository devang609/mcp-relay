import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureDb, closeDb } from './db.js';
import { registerProxyRoutes } from './proxy.js';
import { registerRelayRoutes } from './relay.js';
import { registerCounterRoutes } from './counters.js';
import { fetchTools, searchTools } from './catalog.js';
import { enabledTools, findSession, requireSession } from './sessions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

await ensureDb();

// Behind a hosting proxy (which sets PORT) rate limits must see the visitor, not the proxy
const app = Fastify({ logger: true, trustProxy: !!process.env.PORT });

await app.register(rateLimit, {
  max: 1000,
  timeWindow: '1 minute',
});

// Everything under /api/ needs a tab key, except health and opening a session
app.addHook('preHandler', async (request, reply) => {
  const route = request.routeOptions.url || '';
  if (!route.startsWith('/api/') || route === '/api/health' || route === '/api/session') return;
  if (!requireSession(request, reply)) return reply;
});

// API routes (after the hook so it applies to them)
registerProxyRoutes(app);
registerRelayRoutes(app);
registerCounterRoutes(app);

// Catalog routes
app.post('/api/catalog/connect', async (request, reply) => {
  const { serverUrl, apiKey } = request.body as { serverUrl: string; apiKey?: string };
  const session = findSession(request)!;

  try {
    const tools = await fetchTools(serverUrl, apiKey);
    const tokenWeight = JSON.stringify(tools.map(t => t.inputSchema)).length;
    session.catalogs.set(serverUrl, tools);

    return reply.send({
      toolCount: tools.length,
      schemaTokenWeight: Math.ceil(tokenWeight / 4),
      tools: tools.map(t => ({ name: t.name, description: t.description })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return reply.status(502).send({ error: message });
  }
});

app.get('/api/catalog/search', async (request, reply) => {
  const { q } = request.query as { q?: string };
  return reply.send(searchTools(enabledTools(findSession(request)!), q || '*'));
});

app.get('/api/catalog/all', async (request, reply) => {
  return reply.send(enabledTools(findSession(request)!).map(({ name, description, serverUrl }) => ({ name, description, serverUrl })));
});

app.get('/api/catalog/all-schemas', async (request, reply) => {
  return reply.send(enabledTools(findSession(request)!));
});

app.get('/api/catalog/schema/:toolName', async (request, reply) => {
  const { toolName } = request.params as { toolName: string };
  const schema = enabledTools(findSession(request)!).find(s => s.name === toolName);
  if (!schema) return reply.status(404).send({ error: 'Tool not found' });
  return reply.send(schema);
});

// Health check
app.get('/api/health', async () => {
  return { status: 'ok', timestamp: Date.now() };
});

// Serve static files in production
const clientPath = path.join(__dirname, '..', 'client');
try {
  await app.register(fastifyStatic, {
    root: clientPath,
    prefix: '/',
    wildcard: false,
  });
  app.setNotFoundHandler(async (_request, reply) => {
    return reply.sendFile('index.html');
  });
} catch {
  // Client build may not exist yet during development
}

const port = parseInt(process.env.PORT || '3000');
// Hosts that set PORT need all interfaces; a local run stays on loopback
const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');

try {
  await app.listen({ port, host });
  console.log(`MCPRelay server running on ${host}:${port}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

process.on('SIGTERM', () => {
  closeDb();
  process.exit(0);
});
