import type { FastifyInstance } from 'fastify';
import { safePost, assertAllowedUrl, outboundStats, BlockedUrlError, BusyError, TimeoutError, type SafeResponse } from './safe-fetch.js';

export function registerProxyRoutes(app: FastifyInstance) {
  app.post('/api/proxy/tool-call', async (request, reply) => {
    const { serverUrl, apiKey, toolName, args } = request.body as {
      serverUrl: string;
      apiKey?: string;
      toolName: string;
      args: Record<string, unknown>;
    };

    try {
      assertAllowedUrl(serverUrl);
    } catch (err) {
      return reply.status(400).send({ error: { message: (err as Error).message } });
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
    };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    let response: SafeResponse;
    try {
      response = await safePost(serverUrl, {
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: {
            name: toolName,
            arguments: args,
          },
        }),
      });
    } catch (err) {
      const status = err instanceof TimeoutError ? 504 : err instanceof BusyError ? 503 : err instanceof BlockedUrlError ? 400 : 0;
      if (!status) throw err;
      return reply.status(status).send({ error: { message: (err as Error).message } });
    }

    if (!response.ok) {
      const text = await response.text();
      return reply.status(502).send({
        error: { message: `Upstream returned ${response.status}: ${text.slice(0, 300)}` },
      });
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const text = await response.text();
      if (text.length > 2 * 1024 * 1024) {
        return reply.send({
          result: { content: [{ type: 'text', text: '(Response truncated — exceeded 2MB)' }] },
        });
      }
      const events = text.split('\n\n').filter(Boolean);
      for (const evt of events) {
        const dataLine = evt.split('\n').find((l: string) => l.startsWith('data: '));
        if (dataLine) {
          try {
            const data = JSON.parse(dataLine.slice(6));
            if (data.result || data.error) {
              return reply.send(data);
            }
          } catch {
            // skip malformed
          }
        }
      }
      return reply.status(502).send({ error: 'No valid JSON-RPC in SSE stream' });
    }

    // Passed through as received: decoding and re-encoding it would double the memory used
    return reply.type('application/json; charset=utf-8').send(response.body);
  });

  app.get('/api/proxy/stats', async (_request, reply) => {
    return reply.send(outboundStats());
  });
}
