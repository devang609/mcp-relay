import { state } from './state.js';
import { apiFetch } from './session.js';

let relayStarted = false;
let onSynced: () => void = () => {};
export const toolServerCache = new Map<string, Set<string>>();

/** Whether the backend API server is reachable (false on static deploys) */
export let serverAvailable = false;
let serverProbed = false;

/** Probe the server once; resolves when the probe finishes */
export async function probeServer(): Promise<boolean> {
  if (serverProbed) return serverAvailable;
  serverProbed = true;
  try {
    // Static hosting answers this with a 404 or the app's own HTML
    const res = await fetch('/api/health');
    serverAvailable = res.ok && (await res.json()).status === 'ok';
  } catch {
    serverAvailable = false;
  }
  return serverAvailable;
}

export async function refreshToolServerCache() {
  if (!serverAvailable) return;
  try {
    const res = await apiFetch('/api/catalog/all-schemas');
    if (!res.ok) return;
    const tools = await res.json() as Array<{ name: string; serverUrl: string }>;
    toolServerCache.clear();
    for (const t of tools) {
      let set = toolServerCache.get(t.serverUrl);
      if (!set) { set = new Set(); toolServerCache.set(t.serverUrl, set); }
      set.add(t.name);
    }
  } catch {}
}

export async function registerRelayServers() {
  if (!serverAvailable) return;
  const serverUrls = state.servers.filter(s => s.enabled).map(s => s.url);
  try {
    await apiFetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverUrls, keepUrls: state.servers.map(s => s.url) }),
    });
  } catch {}
}

/** Opens the session and reconnects every server: needed on load and after the server forgets us */
async function syncSession() {
  await registerRelayServers();
  await Promise.allSettled(state.servers.map(s => apiFetch('/api/catalog/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serverUrl: s.url, apiKey: s.apiKey || undefined }),
  })));
  await refreshToolServerCache();
  onSynced();
}

export function findServerForTool(toolName: string): string {
  for (const s of state.servers) {
    if (!s.enabled) continue;
    const cached = toolServerCache.get(s.url);
    if (cached?.has(toolName)) return s.url;
  }
  return state.servers.find(s => s.enabled)?.url || '';
}

export function findApiKeyForTool(toolName: string): string | undefined {
  for (const s of state.servers) {
    if (!s.enabled) continue;
    const cached = toolServerCache.get(s.url);
    if (cached?.has(toolName)) return s.apiKey;
  }
  return undefined;
}

function updateRelayStats() {
  const sideEl = document.querySelector('.stat-value.relay');
  if (sideEl) sideEl.textContent = String(state.relayToolCalls);
}

interface RelayJob {
  id: string;
  method: string;
  params: { name: string; arguments?: Record<string, unknown> };
}

async function runJob(job: RelayJob) {
  const { name: toolName, arguments: args } = job.params;
  let outcome: { result?: unknown; error?: string };
  try {
    const res = await apiFetch('/api/proxy/tool-call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverUrl: findServerForTool(toolName),
        apiKey: findApiKeyForTool(toolName),
        toolName,
        args: args || {},
      }),
    });
    const data = await res.json() as { result?: unknown; error?: string | { message?: string } };
    if (data.error) {
      const message = typeof data.error === 'string' ? data.error : data.error.message;
      outcome = { error: message || 'Tool call failed' };
    } else {
      outcome = { result: data.result };
    }
  } catch (err) {
    outcome = { error: err instanceof Error ? err.message : String(err) };
  }

  await apiFetch(`/relay/result/${job.id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(outcome),
  }).catch(() => {});
  state.relayToolCalls++;
  updateRelayStats();
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function pollLoop() {
  await syncSession();
  while (true) {
    try {
      const response = await apiFetch('/relay/poll');
      if (response.status === 401) {
        await pause(2000);
        await syncSession();
        continue;
      }
      if (!response.ok) {
        await pause(3000);
        continue;
      }
      const data = await response.json() as { job: RelayJob | null };
      // Not awaited, so a slow tool doesn't hold up the next job
      if (data.job) runJob(data.job);
    } catch {
      await pause(3000);
    }
  }
}

export function startRelayPolling(afterSync: () => void) {
  onSynced = afterSync;
  if (!serverAvailable || relayStarted) return;
  relayStarted = true;
  pollLoop();
}
