import { state, escapeHtml, renderApp } from '../state.js';
import { isModelLoaded, getCurrentModelId } from '../model/webllm-engine.js';
import {
  handleApiRequest,
  startApiServer,
  stopApiServer,
  getApiServerStatus,
  onApiServerStatusChange,
  isApiReady,
} from '../api-server/bridge.js';
import type { ApiFormat } from '../api-server/formats.js';

let selectedFormat: ApiFormat = 'openai';
let testPrompt = 'Hello! What can you do?';
let testResponse = '';
let testLatency = 0;
let testing = false;
let streamOutput = '';

const MODEL_ALIASES: Record<ApiFormat, string> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-haiku-20240307',
  gemini: 'gemini-1.5-flash',
};

function getModelAlias(): string {
  return MODEL_ALIASES[selectedFormat];
}

export function renderApi(): string {
  const status = getApiServerStatus();
  const loaded = isApiReady();
  const modelId = getCurrentModelId() || (state.cloudMode ? `cloud:${state.cloudProvider}` : 'none');

  return `
    <div style="display:flex; flex-direction:column; gap:16px; padding:24px; overflow-y:auto; flex:1; min-height:0; max-width:860px; margin:0 auto; width:100%;">

      <!-- Server status -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">Model API</span>
          <div style="display:flex; align-items:center; gap:8px;">
            <div class="status-dot ${loaded ? 'ready' : 'idle'}"></div>
            <span style="font-size:12px; color:var(--text-muted);">${loaded ? (isModelLoaded() ? 'Local model' : 'Cloud mode') : 'No model loaded'}</span>
          </div>
        </div>
        <div style="font-size:13px; color:var(--text-secondary); margin-bottom:16px;">
          Send your model requests in <strong>OpenAI</strong>, <strong>Anthropic</strong>, or <strong>Gemini</strong> format, from this page or from another tab on this site. This is not an HTTP server, so apps outside the browser can't call it.
        </div>

        ${!loaded ? `
          <div style="padding:12px; background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.2); border-radius:var(--radius); font-size:13px; color:var(--error);">
            Load a model or add a cloud API key from the LLM tab first.
          </div>
        ` : `
          <!-- Connection info -->
          <div style="display:flex; flex-direction:column; gap:10px; padding:16px; background:var(--bg-tertiary); border-radius:var(--radius); border:1px solid var(--border);">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span style="font-size:12px; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.5px;">Backend</span>
              <span style="font-size:13px; font-weight:600; color:var(--text-primary); font-family:'JetBrains Mono',monospace;">${escapeHtml(isModelLoaded() ? modelId : 'Cloud (' + state.cloudProvider + ')')}</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span style="font-size:12px; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.5px;">Responds As</span>
              <span style="font-size:13px; font-weight:600; color:var(--accent); font-family:'JetBrains Mono',monospace;">${escapeHtml(getModelAlias())}</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span style="font-size:12px; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.5px;">Requests Served</span>
              <span style="font-size:13px; font-weight:600; color:var(--text-primary);">${status.requestCount}</span>
            </div>
          </div>
        `}
      </div>

      <!-- Format selector + endpoint -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">API Format</span>
        </div>
        <div style="display:flex; gap:8px; margin-bottom:16px;">
          ${(['openai', 'anthropic', 'gemini'] as ApiFormat[]).map(f => `
            <button class="btn ${f === selectedFormat ? 'btn-primary' : ''}" data-format="${f}" style="flex:1; text-transform:capitalize;">
              ${f === 'openai' ? 'OpenAI' : f === 'anthropic' ? 'Anthropic' : 'Gemini'}
            </button>
          `).join('')}
        </div>

        <div style="display:flex; flex-direction:column; gap:8px;">
          <div style="display:flex; align-items:center; gap:8px;">
            <span style="font-size:12px; color:var(--text-muted); min-width:70px;">Model ID</span>
            <code style="flex:1; padding:8px 10px; background:var(--bg-primary); border:1px solid var(--border); border-radius:var(--radius); font-size:12px; font-family:'JetBrains Mono',monospace; color:var(--text-secondary);">${escapeHtml(getModelAlias())} <span style="color:var(--text-muted);">(alias for ${escapeHtml(modelId || 'local')})</span></code>
          </div>
        </div>
      </div>

      <!-- Test playground -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">Test Playground</span>
        </div>
        <div style="display:flex; flex-direction:column; gap:8px;">
          <textarea class="input-field" id="api-test-prompt" rows="3" style="font-size:13px; resize:vertical; font-family:inherit;">${escapeHtml(testPrompt)}</textarea>
          <button class="btn btn-primary" id="btn-api-test" ${!loaded || testing ? 'disabled' : ''}>
            ${testing ? 'Running...' : `Send as ${selectedFormat === 'openai' ? 'OpenAI' : selectedFormat === 'anthropic' ? 'Anthropic' : 'Gemini'} Request`}
          </button>
        </div>
        ${testResponse ? `
          <div style="margin-top:12px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <span style="font-size:12px; color:var(--text-muted);">Response (${selectedFormat} format)</span>
              <span style="font-size:11px; color:var(--accent);">${testLatency}ms</span>
            </div>
            <pre style="padding:12px; background:var(--bg-primary); border:1px solid var(--border); border-radius:var(--radius); font-size:11px; font-family:'JetBrains Mono',monospace; color:var(--text-primary); overflow-x:auto; white-space:pre-wrap; max-height:300px; overflow-y:auto; margin:0;">${escapeHtml(testResponse)}</pre>
          </div>
        ` : ''}
      </div>

      <!-- Client library snippet -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">Call It From Another Tab</span>
          <button class="btn btn-sm" id="btn-copy-client">Copy</button>
        </div>
        <div style="font-size:12px; color:var(--text-muted); margin-bottom:8px;">
          Keep this tab open with a model or cloud key ready, then run this in another tab on ${escapeHtml(window.location.origin)}:
        </div>
        <pre style="padding:12px; background:var(--bg-primary); border:1px solid var(--border); border-radius:var(--radius); font-size:11px; font-family:'JetBrains Mono',monospace; color:var(--text-secondary); overflow-x:auto; white-space:pre-wrap; margin:0;" id="client-snippet">${escapeHtml(getClientSnippet())}</pre>
      </div>
    </div>
  `;
}

function getClientSnippet(): string {
  return `// MCPRelay Client — paste in another same-origin tab's console
const channel = new BroadcastChannel('mcprelay-api');

async function mcprelayChat(prompt, format = 'openai') {
  const id = crypto.randomUUID();
  const body = format === 'openai'
    ? { model: 'local', messages: [{ role: 'user', content: prompt }] }
    : format === 'anthropic'
    ? { model: 'local', max_tokens: 1024, messages: [{ role: 'user', content: prompt }] }
    : { contents: [{ parts: [{ text: prompt }] }] };

  return new Promise((resolve) => {
    const handler = (ev) => {
      if (ev.data.id === id) {
        channel.removeEventListener('message', handler);
        resolve(ev.data.body);
      }
    };
    channel.addEventListener('message', handler);
    channel.postMessage({ id, format, body });
  });
}

// Usage:
// const res = await mcprelayChat("What is WebGPU?");
// console.log(res.choices[0].message.content);`;
}

function buildTestBody(format: ApiFormat, prompt: string): any {
  switch (format) {
    case 'openai':
      return { model: getModelAlias(), messages: [{ role: 'user', content: prompt }], temperature: 0.3 };
    case 'anthropic':
      return { model: getModelAlias(), max_tokens: 1024, messages: [{ role: 'user', content: prompt }], temperature: 0.3 };
    case 'gemini':
      return { contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3 } };
  }
}

export function attachApiEvents() {
  onApiServerStatusChange(() => renderApp());

  // Start the BroadcastChannel server if model/cloud is ready
  if (isApiReady()) {
    startApiServer();
  }

  // Format selector
  document.querySelectorAll('[data-format]').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedFormat = (btn as HTMLElement).dataset.format as ApiFormat;
      renderApp();
    });
  });

  // Test button
  document.getElementById('btn-api-test')?.addEventListener('click', async () => {
    const textarea = document.getElementById('api-test-prompt') as HTMLTextAreaElement;
    const prompt = textarea?.value?.trim();
    if (!prompt) return;

    testPrompt = prompt;
    testing = true;
    testResponse = '';
    streamOutput = '';
    renderApp();

    const body = buildTestBody(selectedFormat, prompt);
    const result = await handleApiRequest(selectedFormat, body);

    testResponse = JSON.stringify(result.body, null, 2);
    testLatency = result.latencyMs;
    testing = false;
    renderApp();
  });

  // Copy client snippet
  document.getElementById('btn-copy-client')?.addEventListener('click', async () => {
    const text = document.getElementById('client-snippet')?.textContent || '';
    await navigator.clipboard.writeText(text);
    const btn = document.getElementById('btn-copy-client');
    if (btn) { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Copy'; }, 1500); }
  });
}
