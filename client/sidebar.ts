import { state, escapeHtml, formatNumber, formatVRAM } from './state.js';
import { isModelLoaded, getCurrentModelId } from './model/webllm-engine.js';
import { CLOUD_PROVIDERS } from './model/cloud-provider.js';
import { toolServerCache, serverAvailable } from './poller.js';
import { relayKey } from './session.js';

export function renderGPUInfo(): string {
  const caps = state.gpuCaps;
  if (!caps?.supported || !caps.adapterInfo) return '';

  const info = caps.adapterInfo;
  const gpuName = [info.device, info.description, info.architecture]
    .filter(Boolean)
    .join(' ')
    .trim() || 'Unknown GPU';
  const vendor = info.vendor || '';

  return `
    <div style="padding:8px 10px; background:var(--bg-tertiary); border-radius:var(--radius); font-size:12px; margin-bottom:8px; border-left:3px solid var(--success);">
      <div style="display:flex; align-items:center; gap:6px; margin-bottom:4px;">
        <span style="color:var(--success); font-weight:600;">GPU Detected</span>
      </div>
      <div style="color:var(--text-primary); font-weight:500;">${escapeHtml(gpuName)}</div>
      ${vendor ? `<div style="color:var(--text-muted);">${escapeHtml(vendor)}</div>` : ''}
      <div style="color:var(--text-secondary); margin-top:4px;">
        ~${formatVRAM(caps.estimatedVRAM)} VRAM available
        · Buffer limit ${formatVRAM(Math.round((caps.limits?.maxBufferSize || 0) / (1024*1024)))}
      </div>
    </div>
  `;
}

export function renderModelCard(): string {
  const statusClass = state.modelStatus === 'ready' ? 'ready' : state.modelStatus === 'loading' ? 'loading' : state.modelStatus === 'error' ? 'error' : 'idle';
  const cloudProvider = CLOUD_PROVIDERS.find(p => p.id === state.cloudProvider);
  const statusText = state.cloudMode
    ? `☁ ${cloudProvider?.name || 'Cloud'} · ${cloudProvider?.defaultModel || 'unknown model'}`
    : state.modelStatus === 'ready'
    ? `${getCurrentModelId()?.split('-').slice(0, 3).join(' ') || 'Model'} loaded`
    : state.modelStatus === 'loading'
    ? state.modelProgress?.text || 'Loading...'
    : 'No model loaded';

  const models = state.gpuCaps?.allModels || [];
  const fittingModels = models.filter(m => m.fits);
  const modelOptions = fittingModels.map(m =>
    `<option value="${m.id}" ${m.id === state.selectedModel ? 'selected' : ''}>${m.label} — ${m.downloadMB}MB download${!m.codeCapable ? ' ⚠' : ''}</option>`
  ).join('');

  let progressHtml = '';
  if (state.modelStatus === 'loading') {
    const progress = state.modelProgress || { progress: 0, text: 'Starting download...' };
    const modelLabel = models.find(m => m.id === state.selectedModel)?.label || state.selectedModel;
    progressHtml = `
      <div style="margin-top:8px;">
        ${renderGPUInfo()}
        <div style="font-size:12px; color:var(--text-muted); margin:6px 0 4px;">
          Auto-loading <strong style="color:var(--text);">${modelLabel}</strong> (~${models.find(m => m.id === state.selectedModel)?.downloadMB || '?'}MB)...
        </div>
        <div class="progress-bar">
          <div class="progress-fill" style="width: ${progress.progress}%"></div>
        </div>
      </div>
    `;
  }

  const noGPU = !state.gpuCaps?.supported;
  const gpuButNoFit = state.gpuCaps?.supported && fittingModels.length === 0;

  // Contextual: compact on non-LLM tabs
  if (state.view !== 'llm') {
    return `
      <div class="card">
        <div class="card-header">
          <span class="card-title">Model</span>
          <div class="status-dot ${statusClass}"></div>
        </div>
        <div class="model-status">
          <div class="status-dot ${statusClass}"></div>
          <span>${statusText}</span>
        </div>
      </div>
    `;
  }

  return `
    <div class="card">
      <div class="card-header">
        <span class="card-title">Model</span>
        <div class="status-dot ${statusClass}"></div>
      </div>
      <div class="model-status">
        <div class="status-dot ${statusClass}"></div>
        <span>${statusText}</span>
      </div>
      ${progressHtml}

      ${state.cloudMode ? `
        <div style="margin-top:8px; display:flex; flex-direction:column; gap:6px;">
          <div style="font-size:12px; color:var(--text-muted);">Provider</div>
          <select class="input-field" id="cloud-provider-select" style="font-size:12px;">
            ${CLOUD_PROVIDERS.map(p => `<option value="${p.id}" ${p.id === state.cloudProvider ? 'selected' : ''}>${p.name} (${p.defaultModel})</option>`).join('')}
          </select>
          <div style="font-size:12px; color:var(--text-muted);">API Key</div>
          <input class="input-field" type="password" id="cloud-key-input" placeholder="sk-... or gsk_..." style="font-size:12px;" />
          <button class="btn" id="btn-use-cloud" style="font-size:12px;">Update Cloud Key</button>
          <button class="btn btn-sm" id="btn-remove-key">Remove saved key</button>
          ${state.gpuCaps?.supported ? `
            <div style="border-top:1px solid var(--border); padding-top:8px; margin-top:4px;">
              <button class="btn" id="btn-switch-local" style="font-size:12px;">Switch to Local Model (LiteRT-LM)</button>
            </div>
          ` : ''}
        </div>
      ` : ''}

      ${state.modelStatus === 'ready' && !state.cloudMode && state.gpuCaps?.supported ? `
        <div style="margin-top:8px;">
          ${renderGPUInfo()}
          <details style="margin-top:8px;">
            <summary style="font-size:12px; color:var(--accent); cursor:pointer;">Change model</summary>
            <div style="margin-top:8px; display:flex; flex-direction:column; gap:6px;">
              ${fittingModels.length > 0 ? `
                <select class="input-field" id="model-select" style="font-size:12px;">
                  ${modelOptions}
                </select>
                <button class="btn" id="btn-load-model" style="font-size:12px;">Load Different Model</button>
              ` : ''}
              <div style="border-top:1px solid var(--border); padding-top:8px; margin-top:8px;">
                <div style="font-size:12px; color:var(--text-muted); margin-bottom:4px;">or switch to a cloud API</div>
                <select class="input-field" id="cloud-provider-select" style="margin-bottom:4px; font-size:12px;">
                  ${CLOUD_PROVIDERS.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}
                </select>
                <input class="input-field" type="password" id="cloud-key-input" placeholder="sk-... or gsk_..." style="font-size:12px;" />
                <button class="btn" id="btn-use-cloud" style="font-size:12px; margin-top:4px;">Use Cloud Key</button>
              </div>
            </div>
          </details>
        </div>
      ` : ''}

      ${state.modelStatus === 'error' && state.gpuCaps?.supported ? `
        <div style="margin-top:8px;">
          ${renderGPUInfo()}
          <div style="font-size:12px; color:var(--error); margin:6px 0;">
            Model failed to load. Try a smaller model or use a cloud key.
          </div>
          ${fittingModels.length > 0 ? `
            <select class="input-field" id="model-select" style="font-size:12px;">
              ${modelOptions}
            </select>
            <button class="btn" id="btn-load-model" style="margin-top:4px;">Try Again</button>
          ` : ''}
        </div>
      ` : ''}

      ${state.modelStatus === 'idle' && !state.cloudMode ? `
        <div style="margin-top: 12px; display: flex; flex-direction: column; gap: 8px;">
          ${renderGPUInfo()}

          ${noGPU ? `
            <div style="font-size:12px; color:var(--warning); padding:8px 10px; background:rgba(234,179,8,0.06); border-radius:var(--radius); line-height:1.5;">
              <strong>No WebGPU detected.</strong> To run models locally:<br/>
              1. Use <strong>Chrome 113+</strong> or <strong>Edge 113+</strong><br/>
              2. Enable hardware acceleration in Settings &gt; System<br/>
              3. Go to <code style="background:rgba(255,255,255,0.08); padding:1px 4px; border-radius:3px;">chrome://flags/#enable-unsafe-webgpu</code> &rarr; Enabled &rarr; restart<br/>
              ${state.gpuCaps?.reason ? `<details style="margin-top:4px;"><summary style="cursor:pointer; color:var(--text-muted);">Details</summary><div style="margin-top:4px; font-family:'JetBrains Mono',monospace; font-size:11px; color:var(--text-muted); word-break:break-all;">${state.gpuCaps.reason}</div></details>` : ''}
            </div>
            <div style="font-size:12px; color:var(--text-secondary); text-align:center; margin:4px 0;">Or use a cloud API key below</div>
          ` : ''}

          ${gpuButNoFit ? `
            <div style="font-size:12px; color:var(--warning); padding:8px 10px; background:rgba(234,179,8,0.06); border-radius:var(--radius); line-height:1.5;">
              GPU detected (~${state.gpuCaps?.estimatedVRAM}MB VRAM) — below the minimum ${models[0]?.vramMB || 945}MB needed for local models. Add an API key below to use a cloud model instead.
            </div>
          ` : ''}

          ${state.gpuCaps?.supported && fittingModels.length > 0 ? `
            <div style="font-size:11px; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.05em; margin-bottom:2px;">Gemma 4 (LiteRT-LM)</div>
            <div style="display:flex; flex-direction:column; gap:4px;">
              ${models.map(m => `
                <div class="model-catalog-item" style="display:flex; align-items:center; justify-content:space-between; padding:8px 10px; border-radius:var(--radius); background:var(--bg-tertiary); border:1px solid var(--border); font-size:12px; opacity:${m.fits ? '1' : '0.35'};">
                  <div style="flex:1; min-width:0;">
                    <div style="font-weight:500; color:${m.fits ? 'var(--text-primary)' : 'var(--text-muted)'};">${m.label}</div>
                    <div style="color:var(--text-muted); font-size:11px;">${m.downloadMB}MB · needs ${(m.vramMB / 1024).toFixed(1)}GB VRAM${!m.fits ? ' · exceeds GPU' : ''}</div>
                  </div>
                  ${m.fits ? `<button class="btn btn-sm catalog-load-btn" data-model-id="${m.id}" style="flex-shrink:0; margin-left:8px;">Load</button>` : ''}
                </div>
              `).join('')}
            </div>
            <input type="hidden" id="model-select" value="${state.selectedModel}" />
          ` : ''}

          <div style="text-align:center; color:var(--text-muted); font-size:12px; margin-top:4px;">or use a cloud key</div>

          <div class="input-group">
            <label class="input-label">Cloud API Key</label>
            <select class="input-field" id="cloud-provider-select" style="margin-bottom:4px;">
              ${CLOUD_PROVIDERS.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}
            </select>
            <input class="input-field" type="password" id="cloud-key-input" placeholder="${state.hasCloudKey ? 'Leave blank to use saved key' : 'sk-... or gsk_...'}" />
          </div>
          <button class="btn" id="btn-use-cloud">Use Cloud Key</button>
          ${state.hasCloudKey ? '<button class="btn btn-sm" id="btn-remove-key">Remove saved key</button>' : ''}
        </div>
      ` : ''}
    </div>
  `;
}

export function renderStatsCard(): string {
  return `
    <div class="card">
      <div class="card-header">
        <span class="card-title">Session Stats</span>
      </div>
      <div class="stat-grid">
        <div class="stat">
          <div class="stat-value accent">${formatNumber(state.totalTokens)}</div>
          <div class="stat-label">Tokens Used</div>
        </div>
        <div class="stat">
          <div class="stat-value">${state.totalQueries}</div>
          <div class="stat-label">Queries</div>
        </div>
        <div class="stat">
          <div class="stat-value success">${state.totalToolCalls}</div>
          <div class="stat-label">Tool Calls</div>
        </div>
      </div>
    </div>
  `;
}

export function renderServersCard(): string {
  const serverList = state.servers.filter(s => s.enabled).map(s => {
    const count = toolServerCache.get(s.url)?.size ?? 0;
    const status = !serverAvailable ? 'needs backend'
      : count ? `${count} tool${count === 1 ? '' : 's'}` : 'no tools';
    return `
    <div class="server-item" title="${escapeHtml(s.url)}">
      <div class="server-info">
        <div class="status-dot ${count ? 'ready' : 'idle'}"></div>
        <span class="server-name">${escapeHtml(s.name)}</span>
      </div>
      <span class="server-tools">${status}</span>
    </div>
  `;
  }).join('');

  return `
    <div class="card">
      <div class="card-header">
        <span class="card-title">Connected Servers</span>
        <button class="btn btn-sm" id="btn-add-server">+ Add</button>
      </div>
      <div class="server-list">
        ${serverList || '<div style="font-size:12px;color:var(--text-muted);">No servers connected. Add an MCP server to get started.</div>'}
      </div>
    </div>
  `;
}

export function getRelayBaseUrl(): string {
  const loc = window.location;
  if (loc.port === '5173') return `${loc.protocol}//${loc.hostname}:3000`;
  return loc.origin;
}

export function renderRelayCard(): string {
  if (!serverAvailable) {
    return `
    <div class="card">
      <div class="card-header">
        <span class="card-title">Relay Bridge</span>
      </div>
      <div style="font-size:12px; color:var(--text-secondary);">
        Not available here: this deployment serves only the app, with no backend to relay tool calls.
      </div>
    </div>
  `;
  }

  const relayUrl = `${getRelayBaseUrl()}/relay/mcp`;
  const key = relayKey();
  const boxStyle = 'margin-top:8px; padding:8px; background:var(--code-bg); border-radius:var(--radius); font-family:\'JetBrains Mono\',monospace; font-size:11px; word-break:break-all; color:var(--accent-blue);';
  return `
    <div class="card">
      <div class="card-header">
        <span class="card-title">Relay Bridge</span>
      </div>
      <div style="font-size:12px; color:var(--text-secondary);">
        Point Claude Desktop, Cursor, or Codex at this URL, sending the key as a Bearer token.
      </div>
      <div style="${boxStyle}">${escapeHtml(relayUrl)}</div>
      <div style="${boxStyle}">${key.slice(0, 9)}…${key.slice(-4)}</div>
      <div style="display:flex; gap:6px; margin-top:8px;">
        <button class="btn btn-sm" id="btn-copy-relay-url">Copy URL</button>
        <button class="btn btn-sm" id="btn-copy-relay-key">Copy key</button>
      </div>
      <div id="relay-copy-status" style="margin-top:4px; font-size:11px; color:var(--success); display:none;"></div>
      <div style="margin-top:6px; font-size:11px; color:var(--text-muted);">
        ⚠ Keep this tab open: tool calls run here. The key stops working about 2 minutes after you close it. Anyone with the key can use your connected tools.
      </div>
    </div>
  `;
}
