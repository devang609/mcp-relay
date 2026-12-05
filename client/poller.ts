import { state } from './state.js';

let relaySessionId: string | null = null;
let relayInterval: ReturnType<typeof setInterval> | null = null;
export const toolServerCache = new Map<string, Set<string>>();

/** Whether the backend API server is reachable (false on static deploys) */
export let serverAvailable = false;
let serverProbed = false;

/** Probe the server once; resolves when the probe finishes */
export async function probeServer(): Promise<boolean> {
  if (serverProbed) return serverAvailable;
  serverProbed = true;
  // Static deployments (Embarko, Vercel) have no backend — skip the probe
  const host = window.location.hostname;
  if (host.endsWith('.embarko.app') || host.endsWith('.vercel.app') || host.endsWith('.netlify.app')) {
    serverAvailable = false;
    return false;
  }
  try {
    const res = await fetch('/api/catalog/all-schemas', { method: 'HEAD' });
    serverAvailable = res.ok;
  } catch {
    serverAvailable = false;
  }
  return serverAvailable;
}

export async function refreshToolServerCache() {
  if (!serverAvailable) return;
  try {
    const res = await fetch('/api/catalog/all-schemas');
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
  if (!relaySessionId || !serverAvailable) return;
  const serverUrls = state.servers.filter(s => s.enabled).map(s => s.url);
  try {
    await fetch(`/relay/register/${relaySessionId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverUrls }),
    });
  } catch {}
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
  const statsEl = document.querySelector('.relay-call-count');
  if (statsEl) statsEl.textContent = String(state.relayToolCalls);
  const sideEl = document.querySelector('.stat-value.relay');
  if (sideEl) sideEl.textContent = String(state.relayToolCalls);
}

export function startRelayPolling() {
  relaySessionId = 'mcprelay';
  if (!serverAvailable) return;
  registerRelayServers();

  relayInterval = setInterval(async () => {
    if (!relaySessionId) return;

    try {
      const response = await fetch(`/relay/poll/${relaySessionId}`);
      if (!response.ok) return;
      const data = await response.json() as { job: { id: string; method: string; params: { name: string; arguments?: Record<string, unknown> } } | null };

      if (data.job) {
        const { name: toolName, arguments: args } = data.job.params;
        try {
          const proxyRes = await fetch('/api/proxy/tool-call', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              serverUrl: findServerForTool(toolName),
              apiKey: findApiKeyForTool(toolName),
              toolName,
              args: args || {},
            }),
          });
          const proxyData = await proxyRes.json() as { result?: unknown; error?: { message: string } };

          if (proxyData.error) {
            await fetch(`/relay/result/${data.job.id}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ error: proxyData.error.message }),
            });
          } else {
            await fetch(`/relay/result/${data.job.id}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ result: proxyData.result }),
            });
          }
          state.totalToolCalls++;
          updateRelayStats();
        } catch (err) {
          await fetch(`/relay/result/${data.job.id}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
          });
        }
      }
    } catch {}
  }, 800);
}
