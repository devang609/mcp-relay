import { state, escapeHtml, renderApp } from '../state.js';
import { cloudCompletion, CLOUD_PROVIDERS } from '../model/cloud-provider.js';
import { generateCompletionStream, isModelLoaded, resetChat, type ChatMessage } from '../model/webllm-engine.js';
import { getConfig } from '../store/index.js';
import { getAllSchemas } from '../mcp-api.js';

const SYSTEM_PROMPT = `You are a code generator for an MCP (Model Context Protocol) sandbox. Write JavaScript programs that use the available facade API to accomplish the user's goal.

Available API:
- tools.search(query) — search tools by name/description, returns [{name, description, serverUrl}]
- tools.list() — list all available tools
- tools.describe(name) — get JSON schema for a tool
- tools.call(name, args) — call an MCP tool with arguments, returns the result object
- result(value) — set the program's return value (shown in UI)
- console.log(...args) — log output to console
- files.create(name, content, type?) — create a downloadable file the user can save. type defaults to "text/plain". Common types: "text/markdown", "text/html", "text/csv", "application/json"

Write ONLY the JavaScript code, no markdown fences, no explanation. The code runs in a sandboxed QuickJS VM — no DOM, no fetch, no browser APIs. Use only the facade functions above.

All calls are synchronous. Do NOT use await, async, for...of, const, or let. Use var and C-style for loops.

Example — search tools and call one:
var results = tools.search("search");
console.log("Found", results.length, "tools");
if (results.length > 0) {
  var data = tools.call(results[0].name, { query: "hello" });
  result(data);
}

Example — generate a downloadable report:
var all = tools.list();
var lines = ["# MCP Tool Catalog", ""];
for (var i = 0; i < all.length; i++) {
  lines.push("## " + all[i].name);
  lines.push(all[i].description);
  lines.push("");
}
files.create("tool-catalog.md", lines.join("\\n"), "text/markdown");
console.log("Generated catalog with", all.length, "tools");`;

function buildPromptWithContext(userPrompt: string, toolNames: string[]): ChatMessage[] {
  const toolCtx = toolNames.length > 0
    ? `\n\nCurrently connected tools: ${toolNames.slice(0, 30).join(', ')}${toolNames.length > 30 ? ` ... and ${toolNames.length - 30} more` : ''}`
    : '\n\nNo tools are currently connected.';

  return [
    { role: 'system' as const, content: SYSTEM_PROMPT + toolCtx },
    { role: 'user' as const, content: userPrompt },
  ];
}

export function renderSandbox(): string {
  const hasModel = state.modelStatus === 'ready';
  const generating = state.sandboxGenerating;
  const running = state.sandboxRunning;
  const busy = generating || running;

  return `
    <div style="display:flex; flex-direction:column; gap:12px; padding:24px; flex:1; min-height:0; overflow:hidden;">
      <!-- Prompt Input -->
      <div class="card" style="flex-shrink:0;">
        <div class="card-header">
          <span class="card-title">Describe what you want to build</span>
          ${generating ? '<span style="font-size:11px; color:var(--accent);">Generating code...</span>' : ''}
        </div>
        <div style="display:flex; gap:8px;">
          <input class="input-field" id="sandbox-prompt" placeholder="${hasModel ? 'e.g. Search for documentation tools and create a summary report...' : 'Configure a cloud API key or load a model first'}" value="${escapeHtml(state.sandboxPrompt)}" ${!hasModel || busy ? 'disabled' : ''} style="flex:1;" />
          <button class="btn btn-primary" id="sandbox-generate-btn" ${!hasModel || busy || !state.sandboxPrompt.trim() ? 'disabled' : ''}>${generating ? 'Generating...' : 'Generate'}</button>
        </div>
        ${!hasModel ? '<div style="font-size:11px; color:var(--warning); margin-top:6px;">Code generation needs a model or a cloud API key. <button class="btn btn-sm" data-goto-llm>Set up on LLM tab</button></div>' : ''}
      </div>

      <div style="display:flex; gap:16px; flex:1; min-height:0;">
        <!-- Editor -->
        <div style="flex:1; display:flex; flex-direction:column; min-width:0;">
          <div class="card" style="flex:1; display:flex; flex-direction:column;">
            <div class="card-header">
              <span class="card-title">Code Editor</span>
              <div style="display:flex; gap:6px;">
                <button class="btn btn-sm" id="sandbox-template-btn" ${busy ? 'disabled' : ''}>Templates</button>
                <button class="btn btn-primary btn-sm" id="sandbox-run-btn" ${busy ? 'disabled' : ''}>${running ? 'Running...' : 'Run'}</button>
              </div>
            </div>
            <div style="font-size:11px; color:var(--text-muted); margin-bottom:8px;">
              <code>tools.search(q)</code> <code>tools.list()</code> <code>tools.describe(name)</code> <code>tools.call(name, args)</code> <code>files.create(name, content)</code> <code>result(val)</code>
            </div>
            <textarea id="sandbox-editor" class="sandbox-editor" spellcheck="false" ${generating ? 'readonly' : ''}>${escapeHtml(state.sandboxCode)}</textarea>
          </div>
        </div>

        <!-- Output -->
        <div style="flex:1; display:flex; flex-direction:column; min-width:0; gap:12px;">
          <div class="card" style="flex:1; display:flex; flex-direction:column;">
            <div class="card-header">
              <span class="card-title">Console Output</span>
              <button class="btn btn-sm" id="sandbox-clear-btn">Clear</button>
            </div>
            <div id="sandbox-console" style="flex:1; overflow-y:auto; font-family:'JetBrains Mono',monospace; font-size:12px; padding:8px; background:var(--code-bg); border-radius:var(--radius); min-height:100px;">
              ${state.sandboxOutput.length === 0
                ? '<div style="color:var(--text-muted);">Output will appear here when you run code...</div>'
                : state.sandboxOutput.map(line => `<div>${escapeHtml(line)}</div>`).join('')}
            </div>
          </div>

          ${state.sandboxResult !== null ? `
            <div class="card">
              <div class="card-header"><span class="card-title">Return Value</span></div>
              <pre style="font-size:11px; max-height:200px; overflow:auto; padding:8px; background:var(--code-bg); border-radius:var(--radius); white-space:pre-wrap; word-break:break-word;">${escapeHtml(typeof state.sandboxResult === 'string' ? state.sandboxResult : JSON.stringify(state.sandboxResult, null, 2))}</pre>
            </div>
          ` : ''}

          ${state.sandboxFiles.length > 0 ? `
            <div class="card">
              <div class="card-header"><span class="card-title">Generated Files (${state.sandboxFiles.length})</span></div>
              <div style="display:flex; flex-direction:column; gap:6px;">
                ${state.sandboxFiles.map((f, i) => `
                  <div style="display:flex; align-items:center; justify-content:space-between; padding:8px; background:var(--bg-tertiary); border-radius:var(--radius); border:1px solid var(--border);">
                    <div>
                      <div style="font-weight:500; font-size:13px;">${escapeHtml(f.name)}</div>
                      <div style="font-size:11px; color:var(--text-muted);">${escapeHtml(f.type)} &middot; ${formatBytes(f.content.length)}</div>
                    </div>
                    <button class="btn btn-sm btn-primary" data-download-file="${i}">Download</button>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    </div>
  `;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

const TEMPLATES: Record<string, string> = {
  'Search & Call': `// Search for tools and call the first match
const results = tools.search("search");
console.log("Found", results.length, "tools");

if (results.length > 0) {
  var tool = results[0];
  console.log("Calling", tool.name);
  var output = tools.call(tool.name, { query: "hello" });
  result(output);
}`,
  'List All Tools': `// List all available tools
var all = tools.list();
for (var i = 0; i < all.length; i++) {
  console.log(all[i].name, "-", all[i].description.slice(0, 60));
}
result({ totalTools: all.length });`,
  'Generate Report': `// Generate a downloadable tool report
var all = tools.list();
var lines = ["# MCP Tool Report", ""];
for (var i = 0; i < all.length; i++) {
  lines.push("## " + all[i].name);
  lines.push(all[i].description);
  lines.push("Server: " + all[i].serverUrl);
  lines.push("");
}
files.create("tool-report.md", lines.join("\\n"), "text/markdown");
console.log("Report created with", all.length, "tools");`,
};

async function generateCode(prompt: string) {
  state.sandboxCode = '';
  state.sandboxOutput = [];
  state.sandboxResult = null;
  state.sandboxFiles = [];
  state.sandboxGenerating = true;
  // Render once to show "Generating..." state, then block re-renders during streaming
  const app = document.getElementById('app');
  if (app) {
    // Force one render before the guard kicks in
    state.sandboxGenerating = false;
    renderApp();
    state.sandboxGenerating = true;
    // Update UI elements to reflect generating state
    const genBtn = document.getElementById('sandbox-generate-btn') as HTMLButtonElement;
    const runBtn = document.getElementById('sandbox-run-btn') as HTMLButtonElement;
    const editor = document.getElementById('sandbox-editor') as HTMLTextAreaElement;
    const tplBtn = document.getElementById('sandbox-template-btn') as HTMLButtonElement;
    if (genBtn) { genBtn.disabled = true; genBtn.textContent = 'Generating...'; }
    if (runBtn) runBtn.disabled = true;
    if (tplBtn) tplBtn.disabled = true;
    if (editor) { editor.value = ''; editor.readOnly = true; }
  }

  try {
    let toolNames: string[] = [];
    try {
      const schemas = await getAllSchemas();
      toolNames = schemas.map(s => s.name);
    } catch {}

    const messages = buildPromptWithContext(prompt, toolNames);

    const onToken = (token: string) => {
      state.sandboxCode += token;
      // Live-update the textarea without full re-render
      const editor = document.getElementById('sandbox-editor') as HTMLTextAreaElement;
      if (editor) {
        editor.value = state.sandboxCode;
        editor.scrollTop = editor.scrollHeight;
      }
    };

    if (isModelLoaded()) {
      await resetChat();
      await generateCompletionStream(
        messages as any,
        onToken,
        { temperature: 0.2, maxTokens: 2048 }
      );
    } else {
      const cloudKey = await getConfig('cloudApiKey') as string | undefined;
      const providerId = await getConfig('cloudProvider') as string | undefined;
      if (!cloudKey) throw new Error('No model loaded and no cloud API key configured');
      const provider = CLOUD_PROVIDERS.find(p => p.id === providerId) || CLOUD_PROVIDERS[0];
      await cloudCompletion(cloudKey, provider, messages as any, {
        temperature: 0.2,
        maxTokens: 2048,
        onToken,
      });
    }

    // Strip markdown fences if the LLM wrapped them
    state.sandboxCode = stripCodeFences(state.sandboxCode);

    state.sandboxGenerating = false;
    renderApp();

    // Auto-execute
    await executeCode();
  } catch (err) {
    state.sandboxGenerating = false;
    state.sandboxOutput.push(`Generation error: ${err instanceof Error ? err.message : String(err)}`);
    renderApp();
  }
}

function stripCodeFences(code: string): string {
  let c = code.trim();
  if (c.startsWith('```')) {
    const firstNewline = c.indexOf('\n');
    if (firstNewline !== -1) c = c.slice(firstNewline + 1);
  }
  if (c.endsWith('```')) {
    c = c.slice(0, c.lastIndexOf('```'));
  }
  return c.trim();
}

async function executeCode() {
  state.sandboxRunning = true;
  state.sandboxOutput = [];
  state.sandboxResult = null;
  state.sandboxFiles = [];
  renderApp();

  try {
    const { executeSandboxProgram } = await import('../sandbox/engine.js');
    const result = await executeSandboxProgram(state.sandboxCode, state.servers.filter(s => s.enabled));
    if (result.error) {
      state.sandboxOutput.push(`Error: ${result.error}`);
    }
    if (result.value !== undefined) {
      state.sandboxResult = result.value;
    }
    if (result.emittedFiles && result.emittedFiles.length > 0) {
      state.sandboxFiles = result.emittedFiles;
    }
    state.sandboxOutput.push(`--- Completed in ${result.metrics.executionMs}ms | ${result.metrics.toolCalls} tool calls ---`);
  } catch (err) {
    state.sandboxOutput.push(`Error: ${err instanceof Error ? err.message : String(err)}`);
  }

  state.sandboxRunning = false;
  renderApp();
}

export function attachSandboxEvents() {
  const editor = document.getElementById('sandbox-editor') as HTMLTextAreaElement;
  const promptInput = document.getElementById('sandbox-prompt') as HTMLInputElement;

  // Tab key support
  editor?.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = editor.value.substring(0, start) + '  ' + editor.value.substring(end);
      editor.selectionStart = editor.selectionEnd = start + 2;
      state.sandboxCode = editor.value;
    }
  });

  editor?.addEventListener('input', () => {
    state.sandboxCode = editor.value;
  });

  // Prompt input
  promptInput?.addEventListener('input', () => {
    state.sandboxPrompt = promptInput.value;
    const generateBtn = document.getElementById('sandbox-generate-btn') as HTMLButtonElement | null;
    if (generateBtn) generateBtn.disabled = state.modelStatus !== 'ready' || !state.sandboxPrompt.trim();
  });

  promptInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && state.sandboxPrompt.trim() && !state.sandboxGenerating && !state.sandboxRunning) {
      e.preventDefault();
      generateCode(state.sandboxPrompt);
    }
  });

  // Generate button
  document.getElementById('sandbox-generate-btn')?.addEventListener('click', () => {
    if (state.sandboxPrompt.trim()) {
      generateCode(state.sandboxPrompt);
    }
  });

  // Run button
  document.getElementById('sandbox-run-btn')?.addEventListener('click', () => {
    executeCode();
  });

  // Clear button
  document.getElementById('sandbox-clear-btn')?.addEventListener('click', () => {
    state.sandboxOutput = [];
    state.sandboxResult = null;
    state.sandboxFiles = [];
    renderApp();
  });

  // Template button
  document.getElementById('sandbox-template-btn')?.addEventListener('click', () => {
    const names = Object.keys(TEMPLATES);
    const currentIdx = names.findIndex(n => TEMPLATES[n].trim() === state.sandboxCode.trim());
    const next = names[(currentIdx + 1) % names.length];
    state.sandboxCode = TEMPLATES[next];
    renderApp();
  });

  // Download file buttons
  document.querySelectorAll('[data-download-file]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt((btn as HTMLElement).dataset.downloadFile!, 10);
      const file = state.sandboxFiles[idx];
      if (!file) return;
      const blob = new Blob([file.content], { type: file.type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.click();
      URL.revokeObjectURL(url);
    });
  });
}
