import { state, escapeHtml, renderApp } from '../state.js';
import { isModelLoaded, getCurrentModelId } from '../model/webllm-engine.js';
import { CLOUD_PROVIDERS } from '../model/cloud-provider.js';
import { chat } from '../agent/chat.js';

export function renderLLM(): string {
  if (state.messages.length === 0 && !state.isProcessing) {
    return `
      <div class="welcome">
        <h2>LLM in Your Browser</h2>
        <p>Chat with a local LLM running entirely in your browser via WebGPU, or use a cloud API. This is a standalone demo — no MCP tool access.</p>
        <div class="welcome-actions">
          ${!isModelLoaded() && !state.cloudMode
            ? `<button class="btn btn-primary" id="btn-setup">Load a Model</button>`
            : `<button class="btn btn-primary" id="btn-focus-input">Start chatting</button>`
          }
        </div>
      </div>
      ${renderInputArea()}
    `;
  }

  const messagesHtml = state.messages.map(renderMessage).join('');
  return `
    <div class="chat-messages" id="chat-messages">
      ${messagesHtml}
      ${state.isProcessing ? `
        <div id="streaming-msg" class="message assistant" style="display:none;">
          <div class="message-bubble" id="streaming-content"></div>
        </div>
        <div class="execution-status running" id="processing-status"><div class="spinner"></div><span id="status-text">Thinking...</span></div>
      ` : ''}
    </div>
    ${renderInputArea()}
  `;
}

function renderMessage(msg: import('../state.js').ChatMessage): string {
  const isUser = msg.role === 'user';
  let content = escapeHtml(msg.content);

  content = content.replace(/```(\w*)\n([\s\S]*?)```/g, '<pre class="message-code"><code>$2</code></pre>');
  content = content.replace(/`([^`]+)`/g, '<code style="background:var(--bg-tertiary);padding:1px 4px;border-radius:3px;font-size:12px;">$1</code>');
  content = content.replace(/\n/g, '<br>');

  let metaHtml = '';
  if (msg.latencyMs !== undefined) {
    const tokens = (msg.tokensIn || 0) + (msg.tokensOut || 0);
    metaHtml = `
      <div class="message-meta">
        ${msg.model ? `<span style="color:var(--accent);">${escapeHtml(msg.model)}</span>` : ''}
        ${tokens ? `<span>${tokens} tokens</span>` : ''}
        <span>${msg.latencyMs}ms</span>
      </div>
    `;
  }

  return `
    <div class="message ${isUser ? 'user' : 'assistant'}">
      <div class="message-bubble">${content}</div>
      ${metaHtml}
    </div>
  `;
}

function renderInputArea(): string {
  const placeholder = isModelLoaded() || state.cloudMode
    ? 'Chat with the LLM...'
    : 'Load a model or add a cloud API key first...';
  const disabled = state.isProcessing || (!isModelLoaded() && !state.cloudMode);

  return `
    <div class="chat-input-area">
      <div class="chat-input-wrapper">
        <textarea class="chat-input" id="chat-input" placeholder="${placeholder}" ${disabled ? 'disabled' : ''} rows="1"></textarea>
        ${state.isProcessing
          ? '<button class="send-btn stop-btn" id="stop-btn">Stop</button>'
          : `<button class="send-btn" id="send-btn" ${disabled ? 'disabled' : ''}>Send</button>`}
      </div>
    </div>
  `;
}

async function handleSend() {
  const input = document.getElementById('chat-input') as HTMLTextAreaElement;
  if (!input?.value.trim() || state.isProcessing) return;

  const query = input.value.trim();
  input.value = '';
  input.style.height = 'auto';

  state.messages.push({ role: 'user', content: query });
  state.isProcessing = true;
  state.abortController = new AbortController();
  renderApp();

  try {
    let streamingStarted = false;
    const result = await chat({
      query,
      signal: state.abortController.signal,
      onToken: (token) => {
        const streamEl = document.getElementById('streaming-msg');
        const contentEl = document.getElementById('streaming-content');
        const statusEl = document.getElementById('processing-status');
        if (!contentEl) return;
        if (!streamingStarted) {
          streamingStarted = true;
          if (streamEl) streamEl.style.display = '';
          if (statusEl) statusEl.style.display = 'none';
        }
        contentEl.textContent = (contentEl.textContent || '') + token;
        const messagesEl = document.getElementById('chat-messages');
        if (messagesEl) messagesEl.scrollTop = messagesEl.scrollHeight;
      },
    });

    const activeModel = state.cloudMode
      ? (CLOUD_PROVIDERS.find(p => p.id === state.cloudProvider)?.defaultModel || 'cloud')
      : (getCurrentModelId()?.split('-').slice(0, 4).join('-') || 'local');

    state.messages.push({
      role: 'assistant',
      content: result.answer,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      latencyMs: result.latencyMs,
      model: activeModel,
    });

    state.totalQueries++;
    state.totalTokens += result.tokensIn + result.tokensOut;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      state.messages.push({ role: 'assistant', content: 'Chat cancelled.' });
    } else {
      state.messages.push({
        role: 'assistant',
        content: `Error: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  state.isProcessing = false;
  state.abortController = null;
  renderApp();
}

export function attachLLMEvents() {
  const input = document.getElementById('chat-input') as HTMLTextAreaElement;
  const sendBtn = document.getElementById('send-btn') as HTMLButtonElement;

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  });

  input?.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 200) + 'px';
  });

  sendBtn?.addEventListener('click', handleSend);

  document.getElementById('stop-btn')?.addEventListener('click', () => {
    state.abortController?.abort();
  });

  document.getElementById('btn-focus-input')?.addEventListener('click', () => {
    input?.focus();
  });

  document.getElementById('btn-setup')?.addEventListener('click', () => {
    document.querySelector('.side-panel')?.scrollTo({ top: 0, behavior: 'smooth' });
  });

  const messagesEl = document.getElementById('chat-messages');
  if (messagesEl) {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
}
