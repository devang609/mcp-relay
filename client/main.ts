import './style.css';
import { state, setRenderer, renderApp, escapeHtml, DEFAULT_SERVERS } from './state.js';
import { detectWebGPU, checkBrowserCompat } from './model/webgpu-detect.js';
import { loadModel, unloadModel, isModelLoaded } from './model/webllm-engine.js';
import { CLOUD_PROVIDERS } from './model/cloud-provider.js';
import { getConfig, setConfig, getServers, saveServer, exportConfig, importConfig } from './store/index.js';
import { probeServer, startRelayPolling } from './poller.js';
import { renderModelCard, renderStatsCard, renderServersCard, renderRelayCard, getRelayBaseUrl } from './sidebar.js';
import { relayKey } from './session.js';
import { renderLLM, attachLLMEvents } from './tabs/llm.js';
import { renderMCP, attachMCPEvents, reloadSchemas } from './tabs/mcp.js';
import { renderSandbox, attachSandboxEvents } from './tabs/sandbox.js';
import { renderDashboard, attachDashboardEvents } from './tabs/dashboard.js';
import { renderKnowledge, attachKnowledgeEvents } from './tabs/knowledge.js';
import { renderApi, attachApiEvents } from './tabs/api.js';
import { renderForma, attachFormaEvents } from './tabs/forma.js';
import { renderUpscaler, attachUpscalerEvents } from './tabs/upscaler.js';

function renderCompat(): string {
  const compat = checkBrowserCompat();
  if (compat.privateMode) {
    return '<div class="compat-warning">Private browsing detected. MCPRelay needs IndexedDB to store your settings and model weights. Please use a regular browser window.</div>';
  }
  if (!compat.webgpu && !state.cloudMode) {
    return '<div class="banner warning">WebGPU not available. You can still use MCPRelay with a cloud API key (Groq, OpenAI, or OpenRouter).</div>';
  }
  return '';
}

function renderHeader(): string {
  return `
    <header class="header">
      <div class="header-brand">
        <span class="logo">⚡</span>
        <h1>MCPRelay</h1>
        <span class="header-badge">MCP Relay</span>
      </div>
      <nav class="header-nav">
        <button class="nav-tab ${state.view === 'llm' ? 'active' : ''}" data-view="llm" ${state.gpuLocked && state.view !== 'llm' ? 'disabled' : ''}>LLM</button>
        <button class="nav-tab ${state.view === 'mcp' ? 'active' : ''}" data-view="mcp" ${state.gpuLocked && state.view !== 'mcp' ? 'disabled' : ''}>MCP</button>
        <button class="nav-tab ${state.view === 'sandbox' ? 'active' : ''}" data-view="sandbox" ${state.gpuLocked && state.view !== 'sandbox' ? 'disabled' : ''}>Sandbox</button>
        <button class="nav-tab ${state.view === 'dashboard' ? 'active' : ''}" data-view="dashboard" ${state.gpuLocked && state.view !== 'dashboard' ? 'disabled' : ''}>Dashboard</button>
        <button class="nav-tab ${state.view === 'knowledge' ? 'active' : ''}" data-view="knowledge" ${state.gpuLocked && state.view !== 'knowledge' ? 'disabled' : ''}>Knowledge</button>
        <button class="nav-tab ${state.view === 'api' ? 'active' : ''}" data-view="api" ${state.gpuLocked && state.view !== 'api' ? 'disabled' : ''}>API</button>
        <button class="nav-tab ${state.view === 'forma' ? 'active' : ''}" data-view="forma" ${state.gpuLocked && state.view !== 'forma' ? 'disabled' : ''}>Forma 3D</button>
        <button class="nav-tab ${state.view === 'upscaler' ? 'active' : ''}" data-view="upscaler">Upscaler</button>
      </nav>
    </header>
  `;
}

function render() {
  const app = document.getElementById('app')!;
  // Replacing the page drops focus, so note where it was and put it back
  const focused = document.activeElement as HTMLInputElement | null;
  const focusId = focused?.id;
  const selStart = focused?.selectionStart ?? null;
  const selEnd = focused?.selectionEnd ?? null;
  app.innerHTML = `
    ${renderCompat()}
    ${renderHeader()}
    <div class="main-layout">
      <div class="chat-panel">
        ${state.view === 'llm' ? renderLLM() : ''}
        ${state.view === 'mcp' ? renderMCP() : ''}
        ${state.view === 'sandbox' ? renderSandbox() : ''}
        ${state.view === 'dashboard' ? renderDashboard() : ''}
        ${state.view === 'knowledge' ? renderKnowledge() : ''}
        ${state.view === 'api' ? renderApi() : ''}
        ${state.view === 'forma' ? renderForma() : ''}
        ${state.view === 'upscaler' ? renderUpscaler() : ''}
      </div>
      <div class="side-panel">
        ${renderModelCard()}
        ${renderStatsCard()}
        ${renderServersCard()}
        ${renderRelayCard()}
      </div>
    </div>
  `;
  attachEvents();

  const restored = focusId ? document.getElementById(focusId) as HTMLInputElement | null : null;
  if (restored) {
    restored.focus({ preventScroll: true });
    if (selStart !== null && selEnd !== null) restored.setSelectionRange?.(selStart, selEnd);
  }
}

setRenderer(render);

function attachEvents() {
  // Navigation
  document.querySelectorAll('.nav-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      if ((tab as HTMLButtonElement).disabled) return;
      state.view = (tab as HTMLElement).dataset.view as typeof state.view;
      render();
    });
  });

  // Tab-specific events
  if (state.view === 'llm') attachLLMEvents();
  if (state.view === 'mcp') attachMCPEvents();
  if (state.view === 'sandbox') attachSandboxEvents();
  if (state.view === 'dashboard') attachDashboardEvents();
  if (state.view === 'knowledge') attachKnowledgeEvents();
  if (state.view === 'api') attachApiEvents();
  if (state.view === 'forma') attachFormaEvents();
  if (state.view === 'upscaler') attachUpscalerEvents();

  // Sidebar: add server button
  document.getElementById('btn-add-server')?.addEventListener('click', () => {
    state.view = 'mcp';
    render();
  });

  // "Set up a model" shortcuts: the controls live in the LLM tab's sidebar
  document.querySelectorAll('[data-goto-llm]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.view = 'llm';
      render();
      document.querySelector('.side-panel')?.scrollIntoView({ block: 'start' });
    });
  });

  // Sidebar: model events
  attachModelEvents();

  // Copy relay URL and key
  const copyRelayValue = async (value: string, label: string) => {
    const status = document.getElementById('relay-copy-status');
    try {
      await navigator.clipboard.writeText(value);
      if (status) status.textContent = `${label} copied`;
    } catch {
      if (status) status.textContent = 'Copy failed: clipboard access was refused';
    }
    if (status) status.style.display = 'block';
    setTimeout(() => { if (status) status.style.display = 'none'; }, 2000);
  };
  document.getElementById('btn-copy-relay-url')?.addEventListener('click', () => {
    copyRelayValue(`${getRelayBaseUrl()}/relay/mcp`, 'URL');
  });
  document.getElementById('btn-copy-relay-key')?.addEventListener('click', () => {
    copyRelayValue(relayKey(), 'Key');
  });

  // Export/import config
  document.getElementById('btn-export-config')?.addEventListener('click', async () => {
    const json = await exportConfig();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mcprelay-config.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('btn-import-config')?.addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const text = await file.text();
      await importConfig(text);
      state.servers = await getServers();
      location.reload(); // reconnects the imported servers
    };
    input.click();
  });
}

function attachModelEvents() {
  // Load model from catalog
  document.querySelectorAll('.catalog-load-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const modelId = (btn as HTMLElement).dataset.modelId;
      if (!modelId) return;
      state.selectedModel = modelId;
      state.modelStatus = 'loading';
      render();
      try {
        await loadModel(modelId, (progress) => {
          state.modelProgress = progress;
          const statusEl = document.querySelector('.model-status span');
          if (statusEl) statusEl.textContent = progress.text;
          const fill = document.querySelector('.progress-fill') as HTMLElement;
          if (fill) fill.style.width = `${progress.progress}%`;
        });
        state.modelStatus = 'ready';
        await setConfig('selectedModel', modelId);
      } catch (err) {
        state.modelStatus = 'error';
        console.error('Model load failed:', err);
      }
      render();
    });
  });

  // Load model from select
  document.getElementById('btn-load-model')?.addEventListener('click', async () => {
    const select = document.getElementById('model-select') as HTMLSelectElement;
    if (!select) return;
    state.selectedModel = select.value;
    state.modelStatus = 'loading';
    render();
    try {
      await loadModel(state.selectedModel, (progress) => {
        state.modelProgress = progress;
        const statusEl = document.querySelector('.model-status span');
        if (statusEl) statusEl.textContent = progress.text;
        const fill = document.querySelector('.progress-fill') as HTMLElement;
        if (fill) fill.style.width = `${progress.progress}%`;
      });
      state.modelStatus = 'ready';
      await setConfig('selectedModel', state.selectedModel);
    } catch (err) {
      state.modelStatus = 'error';
      console.error('Model load failed:', err);
    }
    render();
  });


  // Cloud key
  document.getElementById('btn-use-cloud')?.addEventListener('click', async () => {
    const keyInput = document.getElementById('cloud-key-input') as HTMLInputElement;
    const providerSelect = document.getElementById('cloud-provider-select') as HTMLSelectElement;

    if (providerSelect) {
      await setConfig('cloudProvider', providerSelect.value);
      state.cloudProvider = providerSelect.value;
    }

    if (keyInput?.value) {
      await setConfig('cloudApiKey', keyInput.value);
    }

    const hasKey = keyInput?.value || await getConfig('cloudApiKey');
    if (!hasKey) return;

    if (isModelLoaded()) {
      await unloadModel();
    }

    await setConfig('preferLocal', false);
    state.hasCloudKey = true;
    state.cloudMode = true;
    state.modelStatus = 'ready';
    render();
  });

  // Live-update provider
  if (state.cloudMode) {
    document.getElementById('cloud-provider-select')?.addEventListener('change', async (e) => {
      const val = (e.target as HTMLSelectElement).value;
      await setConfig('cloudProvider', val);
      state.cloudProvider = val;
      render();
    });
  }

  // Switch back to local
  document.getElementById('btn-switch-local')?.addEventListener('click', async () => {
    // Remember the choice but keep the key for switching back
    await setConfig('preferLocal', true);
    state.cloudMode = false;
    state.modelStatus = 'idle';
    render();

    if (state.gpuCaps?.recommendedModel) {
      autoLoadModel(state.gpuCaps.recommendedModel);
    }
  });

  document.getElementById('btn-remove-key')?.addEventListener('click', async () => {
    if (!confirm('Remove the saved cloud API key from this browser?')) return;
    await setConfig('cloudApiKey', '');
    state.hasCloudKey = false;
    if (state.cloudMode) {
      state.cloudMode = false;
      state.modelStatus = 'idle';
    }
    render();
  });

  // Model select change
  document.getElementById('model-select')?.addEventListener('change', (e) => {
    state.selectedModel = (e.target as HTMLSelectElement).value;
  });
}

async function autoLoadModel(modelId: string) {
  state.modelStatus = 'loading';
  state.selectedModel = modelId;
  render();

  try {
    await loadModel(modelId, (progress) => {
      state.modelProgress = progress;
      const statusEl = document.querySelector('.model-status span');
      if (statusEl) statusEl.textContent = progress.text;
      const fill = document.querySelector('.progress-fill') as HTMLElement;
      if (fill) fill.style.width = `${progress.progress}%`;
    });
    state.modelStatus = 'ready';
    await setConfig('selectedModel', modelId);
  } catch (err) {
    state.modelStatus = 'error';
    console.error('Auto-load model failed:', err);
  }
  render();
}

async function init() {
  if (navigator.storage?.persist) {
    await navigator.storage.persist();
  }

  state.gpuCaps = await detectWebGPU();
  if (state.gpuCaps.recommendedModel) {
    state.selectedModel = state.gpuCaps.recommendedModel;
  }

  // Probe backend once — everything else checks serverAvailable before calling /api/
  await probeServer();

  state.servers = await getServers();
  if (state.servers.length === 0) {
    for (const s of DEFAULT_SERVERS) {
      state.servers.push(s);
      await saveServer(s);
    }
  }

  const savedCloudKey = await getConfig('cloudApiKey');
  state.hasCloudKey = !!savedCloudKey;
  if (savedCloudKey && !await getConfig('preferLocal')) {
    state.cloudMode = true;
    state.cloudProvider = (await getConfig('cloudProvider') as string) || 'groq';
    state.modelStatus = 'ready';
  }

  render();

  // Opens this tab's session, connects its servers and then waits for relay jobs
  startRelayPolling(reloadSchemas);

  const savedModelId = await getConfig('selectedModel') as string | null;
  if (savedModelId && state.gpuCaps.supported && !state.cloudMode) {
    autoLoadModel(savedModelId);
  }
}

init();
