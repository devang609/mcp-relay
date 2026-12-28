import { state, escapeHtml, renderApp } from '../state.js';
import { connectServer as apiConnect, getAllSchemas, callTool } from '../mcp-api.js';
import { serverAvailable, refreshToolServerCache, registerRelayServers, findServerForTool, findApiKeyForTool } from '../poller.js';
import { saveServer, removeServer } from '../store/index.js';
import type { ToolSchema } from '../../shared/types.js';

let cachedSchemas: ToolSchema[] = [];
let schemasLoaded = false;

async function loadSchemas() {
  if (!serverAvailable) { schemasLoaded = true; return; }
  cachedSchemas = await getAllSchemas();
  schemasLoaded = true;
}

function getFilteredTools(): ToolSchema[] {
  if (!schemasLoaded) return [];
  const q = state.mcpToolSearch.toLowerCase();
  if (!q) return cachedSchemas;
  return cachedSchemas.filter(t =>
    t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)
  );
}

function getSelectedToolSchema(): ToolSchema | null {
  if (!state.mcpSelectedTool) return null;
  return cachedSchemas.find(t => t.name === state.mcpSelectedTool) || null;
}

function renderSchemaFields(schema: ToolSchema): string {
  const input = schema.inputSchema as { properties?: Record<string, { type?: string; description?: string }>; required?: string[] };
  const props = input?.properties || {};
  const required = new Set(input?.required || []);

  if (Object.keys(props).length === 0) {
    return '<div style="font-size:12px; color:var(--text-muted);">No parameters required.</div>';
  }

  return Object.entries(props).map(([key, prop]) => `
    <div class="input-group" style="margin-bottom:8px;">
      <label class="input-label">${escapeHtml(key)} ${required.has(key) ? '<span style="color:var(--error);">*</span>' : ''} <span style="color:var(--text-muted); font-weight:normal;">(${escapeHtml(prop.type || 'string')})</span></label>
      ${prop.description ? `<div style="font-size:11px; color:var(--text-muted); margin-bottom:4px;">${escapeHtml(prop.description)}</div>` : ''}
      <input class="input-field tool-param-input" data-param="${escapeHtml(key)}" placeholder="${escapeHtml(prop.type || 'string')}" style="font-size:12px;" />
    </div>
  `).join('');
}

export function renderMCP(): string {
  const tools = getFilteredTools();
  const selected = getSelectedToolSchema();

  return `
    <div style="display:flex; gap:16px; padding:24px; overflow:hidden; flex:1; min-height:0;">
      <!-- Left: servers + tool catalog -->
      <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:12px; overflow-y:auto;">
        <div class="card">
          <div class="card-header"><span class="card-title">Add Server</span></div>
          <div class="input-group" style="margin-bottom:8px;">
            <label class="input-label">Server URL</label>
            <input class="input-field" id="server-url-input" placeholder="https://mcp.example.com/mcp" />
          </div>
          <div class="input-group" style="margin-bottom:8px;">
            <label class="input-label">API Key (optional)</label>
            <input class="input-field" type="password" id="server-key-input" placeholder="Bearer token..." />
          </div>
          <div class="input-group" style="margin-bottom:12px;">
            <label class="input-label">Display Name</label>
            <input class="input-field" id="server-name-input" placeholder="My Server" />
          </div>
          <button class="btn btn-primary" id="btn-connect-server">Connect</button>
          <div id="connect-status" style="margin-top:8px; font-size:13px; display:none;"></div>
        </div>

        ${state.servers.map(s => `
          <div class="card" style="padding:12px;">
            <div style="display:flex; align-items:center; justify-content:space-between;">
              <div>
                <div style="font-weight:600;">${escapeHtml(s.name)}</div>
                <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(s.url)}</div>
              </div>
              <div style="display:flex; gap:8px; align-items:center;">
                <div class="toggle ${s.enabled ? 'active' : ''}" id="toggle-${escapeHtml(s.url)}" data-toggle-server="${escapeHtml(s.url)}" role="switch" aria-checked="${s.enabled}" aria-label="${s.enabled ? 'Disable' : 'Enable'} ${escapeHtml(s.name)}" tabindex="0"></div>
                <button class="btn btn-sm" data-remove-server="${escapeHtml(s.url)}" style="color:var(--error);">Remove</button>
              </div>
            </div>
          </div>
        `).join('')}

        <div class="card">
          <div class="card-header">
            <span class="card-title">Tool Catalog (${cachedSchemas.length})</span>
          </div>
          <input class="input-field" id="mcp-tool-search" placeholder="Search tools..." value="${escapeHtml(state.mcpToolSearch)}" style="font-size:12px; margin-bottom:8px;" />
          <div style="display:flex; flex-direction:column; gap:4px; max-height:400px; overflow-y:auto;">
            ${tools.length === 0 ? `<div style="font-size:12px; color:var(--text-muted); padding:8px;">${!serverAvailable && state.servers.length > 0 ? 'Tools require the backend server. Servers are listed but tools can\'t be discovered in static mode.' : 'No tools found. Connect an MCP server first.'}</div>` : ''}
            ${tools.map(t => `
              <div class="tool-catalog-item ${state.mcpSelectedTool === t.name ? 'selected' : ''}" data-select-tool="${escapeHtml(t.name)}" style="padding:8px 10px; border-radius:var(--radius); background:${state.mcpSelectedTool === t.name ? 'var(--accent-bg)' : 'var(--bg-tertiary)'}; border:1px solid ${state.mcpSelectedTool === t.name ? 'var(--accent)' : 'var(--border)'}; cursor:pointer; font-size:12px;">
                <div style="font-weight:500; color:var(--text-primary);">${escapeHtml(t.name)}</div>
                <div style="color:var(--text-muted); font-size:11px; margin-top:2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(t.description).slice(0, 100)}</div>
                <div style="color:var(--text-muted); font-size:10px; margin-top:2px;">${escapeHtml(t.serverUrl.replace(/^https?:\/\//, '').split('/')[0])}</div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>

      <!-- Right: tool detail + tester -->
      <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:12px; overflow-y:auto;">
        ${selected ? `
          <div class="card">
            <div class="card-header"><span class="card-title">${escapeHtml(selected.name)}</span></div>
            <div style="font-size:13px; color:var(--text-secondary); margin-bottom:12px;">${escapeHtml(selected.description)}</div>
            <div style="font-size:11px; color:var(--text-muted); margin-bottom:12px;">Server: ${escapeHtml(selected.serverUrl)}</div>
            <details style="margin-bottom:12px;">
              <summary style="font-size:12px; color:var(--accent); cursor:pointer;">View JSON Schema</summary>
              <pre style="font-size:11px; max-height:200px; overflow:auto; margin-top:8px; padding:8px; background:var(--code-bg); border-radius:var(--radius); white-space:pre-wrap; word-break:break-word;">${escapeHtml(JSON.stringify(selected.inputSchema, null, 2))}</pre>
            </details>

            <div style="border-top:1px solid var(--border); padding-top:12px;">
              <div style="font-size:13px; font-weight:600; margin-bottom:8px;">Test This Tool</div>
              ${renderSchemaFields(selected)}
              <button class="btn btn-primary" id="btn-test-tool" ${state.mcpTestLoading ? 'disabled' : ''}>${state.mcpTestLoading ? 'Running...' : 'Run Tool'}</button>
            </div>
          </div>

          ${state.mcpTestResult !== null ? `
            <div class="card">
              <div class="card-header"><span class="card-title">Result</span></div>
              <pre style="font-size:11px; max-height:400px; overflow:auto; padding:8px; background:var(--code-bg); border-radius:var(--radius); white-space:pre-wrap; word-break:break-word;">${escapeHtml(state.mcpTestResult)}</pre>
            </div>
          ` : ''}
        ` : `
          <div class="card" style="display:flex; align-items:center; justify-content:center; min-height:200px;">
            <div style="text-align:center; color:var(--text-muted);">
              <div style="font-size:24px; margin-bottom:8px;">&#x1F50D;</div>
              <div>Select a tool from the catalog to view details and test it</div>
            </div>
          </div>
        `}
      </div>
    </div>
  `;
}

function showConnectStatus(msg: string, isError = false) {
  const el = document.getElementById('connect-status');
  if (!el) return;
  el.style.display = 'block';
  el.style.color = isError ? 'var(--error)' : 'var(--success)';
  el.textContent = msg;
}

export function attachMCPEvents() {
  // Load schemas on first visit
  if (!schemasLoaded) {
    loadSchemas().then(() => renderApp());
  }

  // Connect server
  document.getElementById('btn-connect-server')?.addEventListener('click', async () => {
    const urlInput = document.getElementById('server-url-input') as HTMLInputElement;
    const keyInput = document.getElementById('server-key-input') as HTMLInputElement;
    const nameInput = document.getElementById('server-name-input') as HTMLInputElement;

    if (!urlInput?.value?.trim()) {
      showConnectStatus('Server URL is required', true);
      return;
    }

    try { new URL(urlInput.value.trim()); } catch {
      showConnectStatus('Invalid URL format', true);
      return;
    }

    const url = urlInput.value.trim();
    const apiKey = keyInput?.value?.trim() || undefined;
    const name = nameInput?.value?.trim() || new URL(url).hostname;

    const btn = document.getElementById('btn-connect-server') as HTMLButtonElement;
    if (btn) { btn.disabled = true; btn.textContent = 'Connecting...'; }
    showConnectStatus('Connecting to server...', false);

    try {
      const data = await apiConnect(url, apiKey);

      if (data.error) {
        showConnectStatus(`Connection failed: ${data.error}`, true);
        return;
      }

      const server = { url, apiKey, name, enabled: true };
      state.servers.push(server);
      await saveServer(server);

      urlInput.value = '';
      if (keyInput) keyInput.value = '';
      if (nameInput) nameInput.value = '';

      await registerRelayServers();
      await refreshToolServerCache();
      await loadSchemas();
      showConnectStatus(`Connected! Found ${data.toolCount} tools`);
      setTimeout(() => renderApp(), 1500);
    } catch (err) {
      showConnectStatus(`Connection failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Connect'; }
    }
  });

  // Toggle server
  document.querySelectorAll('[data-toggle-server]').forEach(el => {
    el.addEventListener('click', async () => {
      const url = (el as HTMLElement).dataset.toggleServer!;
      const server = state.servers.find(s => s.url === url);
      if (server) {
        server.enabled = !server.enabled;
        await saveServer(server);
        await registerRelayServers();
        await refreshToolServerCache();
        await loadSchemas();
        renderApp();
      }
    });
  });

  // Switches are divs, so give them the keyboard behaviour of a button
  document.querySelectorAll('[data-toggle-server]').forEach(el => {
    el.addEventListener('keydown', (e) => {
      const { key } = e as KeyboardEvent;
      if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        (el as HTMLElement).click();
      }
    });
  });

  // Remove server
  document.querySelectorAll('[data-remove-server]').forEach(el => {
    el.addEventListener('click', async () => {
      const url = (el as HTMLElement).dataset.removeServer!;
      state.servers = state.servers.filter(s => s.url !== url);
      await removeServer(url);
      await registerRelayServers();
      await loadSchemas();
      renderApp();
    });
  });

  // Tool search
  document.getElementById('mcp-tool-search')?.addEventListener('input', (e) => {
    state.mcpToolSearch = (e.target as HTMLInputElement).value;
    renderApp();
  });

  // Select tool
  document.querySelectorAll('[data-select-tool]').forEach(el => {
    el.addEventListener('click', () => {
      state.mcpSelectedTool = (el as HTMLElement).dataset.selectTool!;
      state.mcpTestResult = null;
      renderApp();
    });
  });

  // Test tool
  document.getElementById('btn-test-tool')?.addEventListener('click', async () => {
    const selected = getSelectedToolSchema();
    if (!selected) return;

    const args: Record<string, unknown> = {};
    document.querySelectorAll('.tool-param-input').forEach(input => {
      const key = (input as HTMLInputElement).dataset.param!;
      const val = (input as HTMLInputElement).value.trim();
      if (val) {
        try { args[key] = JSON.parse(val); } catch { args[key] = val; }
      }
    });

    state.mcpTestLoading = true;
    state.mcpTestResult = null;
    renderApp();

    try {
      const data = await callTool(selected.serverUrl, findApiKeyForTool(selected.name), selected.name, args);
      if (data.error) {
        state.mcpTestResult = `Error: ${data.error.message}`;
      } else {
        state.mcpTestResult = JSON.stringify(data.result, null, 2);
      }
      state.totalToolCalls++;
    } catch (err) {
      state.mcpTestResult = `Error: ${err instanceof Error ? err.message : String(err)}`;
    }

    state.mcpTestLoading = false;
    renderApp();
  });
}

export function reloadSchemas() {
  schemasLoaded = false;
  loadSchemas().then(() => renderApp());
}
