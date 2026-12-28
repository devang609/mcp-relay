import { safePost, type SafeResponse } from './safe-fetch.js';
import { MAX_CATALOG_BYTES } from './sessions.js';
import type { ToolSchema, ToolCatalogEntry } from '../shared/types.js';

export async function fetchTools(serverUrl: string, apiKey?: string): Promise<ToolSchema[]> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream',
  };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const response = await safePost(serverUrl, {
    maxBytes: MAX_CATALOG_BYTES,
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    }),
  });

  if (!response.ok) {
    throw new Error(`MCP server returned ${response.status}: ${await response.text()}`);
  }

  const contentType = response.headers.get('content-type') || '';
  let data: {
    result?: { tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> };
    error?: { message: string };
  };

  if (contentType.includes('text/event-stream')) {
    data = await parseSSEResponse(response);
  } else {
    data = await response.json() as typeof data;
  }

  if (data.error) {
    throw new Error(`MCP error: ${data.error.message}`);
  }

  const tools = data.result?.tools || [];
  return tools.map(t => ({
    name: t.name,
    description: t.description || '',
    inputSchema: t.inputSchema || {},
    serverUrl,
  }));
}

async function parseSSEResponse(response: SafeResponse): Promise<any> {
  const text = await response.text();
  const events = text.split('\n\n').filter(Boolean);
  for (const evt of events) {
    const dataLine = evt.split('\n').find(l => l.startsWith('data: '));
    if (dataLine) {
      try {
        const data = JSON.parse(dataLine.slice(6));
        if (data.result || data.error) {
          return data;
        }
      } catch {
        // skip malformed events
      }
    }
  }
  throw new Error('No valid JSON-RPC response found in SSE stream');
}

export function searchTools(tools: ToolSchema[], query: string): ToolCatalogEntry[] {
  const entry = ({ name, description, serverUrl }: ToolSchema) => ({ name, description, serverUrl });
  if (query === '*') return tools.slice(0, 30).map(entry);

  const queryLower = query.toLowerCase();
  const queryWords = queryLower.split(/\s+/);
  const results: Array<ToolCatalogEntry & { score: number }> = [];

  for (const tool of tools) {
    let score = 0;
    const nameLower = tool.name.toLowerCase();
    const descLower = tool.description.toLowerCase();

    if (nameLower === queryLower) score += 10;
    else if (nameLower.includes(queryLower)) score += 5;
    if (descLower.includes(queryLower)) score += 3;

    for (const word of queryWords) {
      if (nameLower.includes(word)) score += 2;
      if (descLower.includes(word)) score += 1;
    }

    if (score > 0) results.push({ ...entry(tool), score });
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, 20);
}
