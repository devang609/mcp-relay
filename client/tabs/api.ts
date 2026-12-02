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
import { exampleCurl, type ApiFormat } from '../api-server/formats.js';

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

function getEndpointPath(format: ApiFormat): string {
  switch (format) {
    case 'openai': return '/v1/chat/completions';
    case 'anthropic': return '/v1/messages';
    case 'gemini': return '/v1beta/models/gemma:generateContent';
  }
}

function getModelAlias(): string {
  return MODEL_ALIASES[selectedFormat];
}

export function renderApi(): string {
  const status = getApiServerStatus();
  const loaded = isApiReady();
  const modelId = getCurrentModelId() || (state.cloudMode ? `cloud:${state.cloudProvider}` : 'none');
  const baseUrl = window.location.origin;

  return `
    <div style="display:flex; flex-direction:column; gap:16px; padding:24px; overflow-y:auto; flex:1; min-height:0; max-width:860px; margin:0 auto; width:100%;">

      <!-- Server status -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">API Server</span>
          <div style="display:flex; align-items:center; gap:8px;">
            <div class="status-dot ${loaded ? 'ready' : 'idle'}"></div>
            <span style="font-size:12px; color:var(--text-muted);">${loaded ? (isModelLoaded() ? 'Local model' : 'Cloud mode') : 'No model loaded'}</span>
          </div>
        </div>
        <div style="font-size:13px; color:var(--text-secondary); margin-bottom:16px;">
          Your browser-loaded model is exposed as a local API. Other apps can send requests in <strong>OpenAI</strong>, <strong>Anthropic</strong>, or <strong>Gemini</strong> format — the model translates between formats automatically.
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
            <span style="font-size:12px; color:var(--text-muted); min-width:70px;">Endpoint</span>
            <code style="flex:1; padding:8px 10px; background:var(--bg-primary); border:1px solid var(--border); border-radius:var(--radius); font-size:12px; font-family:'JetBrains Mono',monospace; color:var(--accent);">${escapeHtml(getEndpointPath(selectedFormat))}</code>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            <span style="font-size:12px; color:var(--text-muted); min-width:70px;">API Key</span>
            <code style="flex:1; padding:8px 10px; background:var(--bg-primary); border:1px solid var(--border); border-radius:var(--radius); font-size:12px; font-family:'JetBrains Mono',monospace; color:var(--text-secondary);">mcprelay <span style="color:var(--text-muted);">(any value accepted)</span></code>
          </div>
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

      <!-- Curl example -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">Example Request</span>
          <button class="btn btn-sm" id="btn-copy-curl">Copy</button>
        </div>
        <pre style="padding:12px; background:var(--bg-primary); border:1px solid var(--border); border-radius:var(--radius); font-size:11px; font-family:'JetBrains Mono',monospace; color:var(--text-secondary); overflow-x:auto; white-space:pre-wrap; margin:0;" id="curl-example">${escapeHtml(exampleCurl(selectedFormat, baseUrl))}</pre>
      </div>

      <!-- How to connect -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">How to Connect Other Apps</span>
        </div>
        <div style="display:flex; flex-direction:column; gap:12px; font-size:13px; color:var(--text-secondary); line-height:1.6;">
          <div style="display:flex; gap:10px;">
            <span style="color:var(--accent); font-weight:600; min-width:20px;">1.</span>
            <span>Keep this MCPRelay tab open — the model runs in your browser's GPU memory.</span>
          </div>
          <div style="display:flex; gap:10px;">
            <span style="color:var(--accent); font-weight:600; min-width:20px;">2.</span>
            <span>In your app's settings, set the <strong>API Base URL</strong> to <code style="background:var(--bg-tertiary); padding:2px 6px; border-radius:4px;">${escapeHtml(window.location.origin)}</code></span>
          </div>
          <div style="display:flex; gap:10px;">
            <span style="color:var(--accent); font-weight:600; min-width:20px;">3.</span>
            <span>Use any value for the API key (e.g. <code style="background:var(--bg-tertiary); padding:2px 6px; border-radius:4px;">mcprelay</code>). No auth needed — it's your local model.</span>
          </div>
          <div style="display:flex; gap:10px;">
            <span style="color:var(--accent); font-weight:600; min-width:20px;">4.</span>
            <span>Choose the format that matches your app (OpenAI, Anthropic, or Gemini). The local Gemma model responds in whichever format you pick.</span>
          </div>
          <div style="padding:10px 12px; background:rgba(96,165,250,0.08); border:1px solid rgba(96,165,250,0.15); border-radius:var(--radius); font-size:12px; color:var(--text-muted); margin-top:4px;">
            <strong style="color:var(--accent);">Same-tab &amp; same-origin apps</strong> can call the API directly via BroadcastChannel. Cross-origin apps (other websites) can connect by opening MCPRelay in a popup — see the client library below.
          </div>
        </div>
      </div>

      <!-- Client library snippet -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">Client Library (Cross-Tab)</span>
          <button class="btn btn-sm" id="btn-copy-client">Copy</button>
        </div>
        <div style="font-size:12px; color:var(--text-muted); margin-bottom:8px;">
          Paste this in your app's console or include it in your code to call MCPRelay from another tab:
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

  // Copy curl
  document.getElementById('btn-copy-curl')?.addEventListener('click', async () => {
    const text = document.getElementById('curl-example')?.textContent || '';
    await navigator.clipboard.writeText(text);
    const btn = document.getElementById('btn-copy-curl');
    if (btn) { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Copy'; }, 1500); }
  });

  // Copy client snippet
  document.getElementById('btn-copy-client')?.addEventListener('click', async () => {
    const text = document.getElementById('client-snippet')?.textContent || '';
    await navigator.clipboard.writeText(text);
    const btn = document.getElementById('btn-copy-client');
    if (btn) { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Copy'; }, 1500); }
  });
}
