import type { ToolSchema, ToolCatalogEntry } from '../shared/types.js';
import { apiFetch } from './session.js';

export async function connectServer(
  serverUrl: string,
  apiKey?: string,
): Promise<{ toolCount: number; schemaTokenWeight: number; error?: string }> {
  const response = await apiFetch('/api/catalog/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serverUrl, apiKey }),
  });
  return response.json();
}

export async function searchCatalog(query: string): Promise<ToolCatalogEntry[]> {
  const res = await apiFetch(`/api/catalog/search?q=${encodeURIComponent(query)}`);
  if (!res.ok) return [];
  return res.json();
}

export async function getAllTools(): Promise<ToolCatalogEntry[]> {
  const res = await apiFetch('/api/catalog/all');
  if (!res.ok) return [];
  return res.json();
}

export async function getAllSchemas(): Promise<ToolSchema[]> {
  const res = await apiFetch('/api/catalog/all-schemas');
  if (!res.ok) return [];
  return res.json();
}

export async function callTool(
  serverUrl: string,
  apiKey: string | undefined,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ result?: unknown; error?: { message: string } }> {
  const response = await apiFetch('/api/proxy/tool-call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serverUrl, apiKey, toolName, args }),
  });
  return response.json();
}
