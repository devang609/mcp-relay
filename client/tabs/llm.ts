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

function markdownToHtml(raw: string): string {
  const lines = raw.split('\n');
  const out: string[] = [];
  let inCode = false;
  let codeLang = '';
  let codeLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Code fence: ```, ~~~, <code>, <Code>, ```lang, ``` lang, etc.
    const fenceOpen = line.match(/^(?:`{3,}|~{3,})\s*(\w*)\s*$/) || line.match(/^<[Cc]ode>\s*$/);
    const fenceClose = /^(?:`{3,}|~{3,})\s*$/.test(line.trim()) || /^<\/[Cc]ode>\s*$/.test(line.trim());

    if (fenceOpen && !inCode) {
      inCode = true;
      codeLang = fenceOpen[1] || '';
      codeLines = [];
      continue;
    }
    if (inCode && fenceClose) {
      out.push(`<pre class="message-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      inCode = false;
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    let escaped = escapeHtml(line);

    // Headings
    const headingMatch = escaped.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const sizes = ['', '1.3em', '1.15em', '1em', '0.95em'];
      out.push(`<div style="font-weight:600;font-size:${sizes[level]};margin:8px 0 4px;">${headingMatch[2]}</div>`);
      continue;
    }

    // Set links aside so later formatting can't write markup into an href
    const links: string[] = [];
    escaped = escaped.replace(/\u0000/g, '').replace(/\[([^\]]+)\]\(([^)]+)\)/g, (whole, text, url) => {
      if (!/^(https?:|mailto:)/i.test(url)) return whole;
      links.push(`<a href="${url}" target="_blank" rel="noopener" style="color:var(--accent);">${text}</a>`);
      return `\u0000${links.length - 1}\u0000`;
    });

    // Inline formatting
    escaped = escaped.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/\*(.+?)\*/g, '<em>$1</em>');
    escaped = escaped.replace(/`([^`]+)`/g, '<code style="background:var(--bg-tertiary);padding:1px 4px;border-radius:var(--radius);font-size:12px;">$1</code>');
    escaped = escaped.replace(/\u0000(\d+)\u0000/g, (_, n) => links[Number(n)]);
    // Unordered list items
    if (/^[-*]\s+/.test(escaped)) {
      escaped = escaped.replace(/^[-*]\s+/, '');
      out.push(`<div style="padding-left:16px;">• ${escaped}</div>`);
      continue;
    }
    // Numbered list items
    const olMatch = escaped.match(/^(\d+)\.\s+(.+)$/);
    if (olMatch) {
      out.push(`<div style="padding-left:16px;">${olMatch[1]}. ${olMatch[2]}</div>`);
      continue;
    }

    // Empty lines become spacing
    if (escaped.trim() === '') {
      out.push('<div style="height:8px;"></div>');
    } else {
      out.push(`<div>${escaped}</div>`);
    }
  }

  // Close unclosed code fence
  if (inCode && codeLines.length > 0) {
    out.push(`<pre class="message-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }

  return out.join('');
}

function renderMessage(msg: import('../state.js').ChatMessage): string {
  const isUser = msg.role === 'user';
  const content = isUser ? escapeHtml(msg.content).replace(/\n/g, '<br>') : markdownToHtml(msg.content);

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
    const sidePanel = document.querySelector('.side-panel') as HTMLElement;
    if (sidePanel) {
      sidePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      sidePanel.style.outline = '2px solid rgba(59, 130, 246, 0.3)';
      setTimeout(() => { sidePanel.style.outline = ''; }, 2000);
    }
  });

  const messagesEl = document.getElementById('chat-messages');
  if (messagesEl) {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
}
