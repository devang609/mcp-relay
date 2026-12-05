import { state, escapeHtml, renderApp } from '../state.js';
import { isModelLoaded, resetChat, generateCompletionStream } from '../model/webllm-engine.js';
import { cloudCompletion, CLOUD_PROVIDERS } from '../model/cloud-provider.js';
import { getConfig } from '../store/index.js';

type FormaEngine = import('forma-3d').FormaEngine;
type FormaSession = import('forma-3d').FormaSession;
type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

let engine: FormaEngine | null = null;
let session: FormaSession | null = null;
let loading = false;
let loadError = '';
let formaSpec: string | null = null;

async function ensureEngine(): Promise<FormaEngine> {
  if (engine) return engine;
  if (loading) throw new Error('Forma is still loading');
  loading = true;
  loadError = '';
  renderApp();
  try {
    const { loadForma } = await import('forma-3d');
    engine = await loadForma();
    session = engine.createSession();
    loading = false;
    renderApp();
    return engine;
  } catch (err) {
    loading = false;
    loadError = err instanceof Error ? err.message : String(err);
    renderApp();
    throw err;
  }
}

function getSession(): FormaSession {
  if (!session) throw new Error('No Forma session');
  return session;
}

async function getFormaSpec(): Promise<string> {
  if (formaSpec) return formaSpec;
  const eng = await ensureEngine();
  formaSpec = eng.spec({ dialect: 'pipe' });
  return formaSpec;
}

function buildFormaPrompt(userPrompt: string, spec: string): ChatMessage[] {
  return [
    {
      role: 'system' as const,
      content: `You are a 3D modeling assistant that writes Forma-Pipe scripts. Forma-Pipe is a declarative language for creating 3D polyhedral models.

Here is the complete Forma-Pipe language reference:
${spec}

RULES:
- Output ONLY valid Forma-Pipe code. No markdown fences, no explanations, no comments.
- Use the pipe syntax: primitive | operation | operation
- Common primitives: box(w,h,d), cyl(r,h), sphere(r), gear(teeth, module=m, h=h, bore=r)
- Common operations: cut(shape), add(shape), bevel("selector", radius), shell(thickness, "face"), mat("name", color=(r,g,b))
- Use at=[(x,y,z), ...] for positioning cuts/adds at multiple locations
- Assign parts with: name = expression
- Keep scripts concise and correct

Example user request: "a plate with 4 bolt holes"
Example output:
plate = box(6, 4, 0.3)
  | cut(cyl(0.3, 1), at=[(-2,-1,0), (-2,1,0), (2,-1,0), (2,1,0)])`
    },
    { role: 'user' as const, content: userPrompt },
  ];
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

async function generateFormaCode(prompt: string) {
  state.formaCode = '';
  state.formaOutput = '';
  state.formaPreviewUrl = '';
  state.formaExportReady = false;
  state.formaGenerating = true;

  // Force one render, then block re-renders during streaming
  state.formaGenerating = false;
  renderApp();
  state.formaGenerating = true;

  const genBtn = document.getElementById('forma-generate-btn') as HTMLButtonElement;
  const runBtn = document.getElementById('forma-run-btn') as HTMLButtonElement;
  const editor = document.getElementById('forma-editor') as HTMLTextAreaElement;
  if (genBtn) { genBtn.disabled = true; genBtn.textContent = 'Generating...'; }
  if (runBtn) runBtn.disabled = true;
  if (editor) { editor.value = ''; editor.readOnly = true; }

  try {
    const spec = await getFormaSpec();
    const messages = buildFormaPrompt(prompt, spec);

    const onToken = (token: string) => {
      state.formaCode += token;
      const editor = document.getElementById('forma-editor') as HTMLTextAreaElement;
      if (editor) {
        editor.value = state.formaCode;
        editor.scrollTop = editor.scrollHeight;
      }
    };

    if (isModelLoaded()) {
      await resetChat();
      await generateCompletionStream(messages as any, onToken, { temperature: 0.2, maxTokens: 2048 });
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

    state.formaCode = stripCodeFences(state.formaCode);
    state.formaGenerating = false;
    renderApp();

    // Auto-build after generation
    await runEval();
  } catch (err) {
    state.formaGenerating = false;
    state.formaOutput = `Generation error: ${err instanceof Error ? err.message : String(err)}`;
    renderApp();
  }
}

async function runEval() {
  const code = state.formaCode.trim();
  if (!code) return;

  state.formaRunning = true;
  state.formaOutput = '';
  state.formaPreviewUrl = '';
  state.formaExportReady = false;
  renderApp();

  try {
    await ensureEngine();
    const s = getSession();
    const obs = s.eval(code, { dialect: 'pipe', strict: true });

    state.formaOutput = obs.text;

    if (obs.ok) {
      const pngBytes = s.exportScenePngBytes(512, state.formaView);
      const blob = new Blob([pngBytes], { type: 'image/png' });
      if (state.formaPreviewUrl) URL.revokeObjectURL(state.formaPreviewUrl);
      state.formaPreviewUrl = URL.createObjectURL(blob);
      state.formaExportReady = true;
    }
  } catch (err) {
    state.formaOutput = `Error: ${err instanceof Error ? err.message : String(err)}`;
  }

  state.formaRunning = false;
  renderApp();
}

async function handleExport(format: 'glb' | 'stl' | 'obj' | 'step' | '3mf') {
  if (!session) return;
  try {
    const bytes = session.exportSceneBytes(format);
    const mimeMap: Record<string, string> = {
      glb: 'model/gltf-binary',
      stl: 'application/sla',
      obj: 'text/plain',
      step: 'application/step',
      '3mf': 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml',
    };
    const blob = new Blob([bytes], { type: mimeMap[format] || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `forma-export.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    state.formaOutput = `Export error: ${err instanceof Error ? err.message : String(err)}`;
    renderApp();
  }
}

async function handleSvgExport() {
  if (!session) return;
  try {
    const svg = session.exportSceneSvg();
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'forma-blueprint.svg';
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    state.formaOutput = `SVG export error: ${err instanceof Error ? err.message : String(err)}`;
    renderApp();
  }
}

async function handleViewChange(view: string) {
  state.formaView = view;
  if (!session || !state.formaExportReady) return;
  try {
    const pngBytes = session.exportScenePngBytes(512, view);
    const blob = new Blob([pngBytes], { type: 'image/png' });
    if (state.formaPreviewUrl) URL.revokeObjectURL(state.formaPreviewUrl);
    state.formaPreviewUrl = URL.createObjectURL(blob);
    renderApp();
  } catch {}
}

const TEMPLATES: Record<string, string> = {
  'Box': 'box(2, 1, 0.5)',
  'Cylinder': 'cyl(1, 2)',
  'Sphere': 'sphere(1)',
  'Bolt Flange': `flange = box(4, 2, 0.4)
  | cut(cyl(0.5, 1))
  | cut(cyl(0.25, 1), at=[(-1.4,-0.5,0), (-1.4,0.5,0), (1.4,-0.5,0), (1.4,0.5,0)])`,
  'Gear': 'gear(20, module=0.5, h=0.3, bore=0.4)',
  'Beveled Box': 'box(2, 2, 1) | bevel("all", 0.15)',
  'Shell': 'box(3, 2, 1.5) | shell(0.1, "top")',
};

export function renderForma(): string {
  const busy = state.formaRunning || loading;
  const views = ['quad', 'front', 'back', 'right', 'left', 'top', 'iso'];

  return `
    <div style="display:flex; flex-direction:column; gap:12px; padding:24px; flex:1; min-height:0; overflow:hidden;">
      <div class="card" style="flex-shrink:0;">
        <div class="card-header">
          <span class="card-title">Forma 3D — Browser Modeling Engine</span>
          ${loading ? '<span style="font-size:11px; color:var(--accent);">Loading WASM (~0.8MB)...</span>' : ''}
          ${loadError ? `<span style="font-size:11px; color:var(--error);">${escapeHtml(loadError)}</span>` : ''}
          ${engine ? '<span style="font-size:11px; color:var(--success);">Engine ready</span>' : ''}
        </div>
        <div style="font-size:12px; color:var(--text-secondary);">
          Write <a href="https://github.com/wrong-nebula/forma" target="_blank" rel="noopener" style="color:var(--accent);">Forma-Pipe</a> scripts to create 3D models. Everything runs in your browser via WASM.
        </div>
      </div>

      <div style="display:flex; gap:16px; flex:1; min-height:0;">
        <!-- Editor -->
        <div style="flex:1; display:flex; flex-direction:column; min-width:0;">
          <div class="card" style="flex-shrink:0;">
            <div class="card-header">
              <span class="card-title">AI Prompt</span>
              <span style="font-size:11px; color:var(--text-muted);">${isModelLoaded() ? 'Local LLM' : 'Cloud API'}</span>
            </div>
            <div style="display:flex; gap:8px;">
              <input id="forma-prompt" class="input-field" type="text" placeholder="Describe a 3D model... e.g. a gear with 20 teeth" value="${escapeHtml(state.formaPrompt)}" ${state.formaGenerating ? 'disabled' : ''} style="flex:1;" />
              <button class="btn btn-primary btn-sm" id="forma-generate-btn" ${state.formaGenerating || (!isModelLoaded() && !state.cloudMode) ? 'disabled' : ''}>${state.formaGenerating ? 'Generating...' : 'Generate'}</button>
            </div>
            ${!isModelLoaded() && !state.cloudMode ? '<div style="font-size:11px; color:var(--text-muted); margin-top:4px;">Load a model or configure a cloud API key to use AI generation</div>' : ''}
          </div>
          <div class="card" style="flex:1; display:flex; flex-direction:column;">
            <div class="card-header">
              <span class="card-title">Forma-Pipe Editor</span>
              <div style="display:flex; gap:6px;">
                <select id="forma-template" class="input-field" style="font-size:11px; width:auto; padding:2px 6px;">
                  <option value="">Templates...</option>
                  ${Object.keys(TEMPLATES).map(name =>
                    `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`
                  ).join('')}
                </select>
                <button class="btn btn-primary btn-sm" id="forma-run-btn" ${busy ? 'disabled' : ''}>${state.formaRunning ? 'Running...' : 'Build'}</button>
              </div>
            </div>
            <textarea id="forma-editor" class="sandbox-editor" spellcheck="false" ${busy ? 'readonly' : ''}>${escapeHtml(state.formaCode)}</textarea>
          </div>
        </div>

        <!-- Preview & Output -->
        <div style="flex:1; display:flex; flex-direction:column; min-width:0; gap:12px;">
          <div class="card" style="flex:1; display:flex; flex-direction:column;">
            <div class="card-header">
              <span class="card-title">Preview</span>
              <div style="display:flex; gap:4px; align-items:center;">
                <select id="forma-view-select" class="input-field" style="font-size:11px; width:auto; padding:2px 6px;">
                  ${views.map(v =>
                    `<option value="${v}" ${v === state.formaView ? 'selected' : ''}>${v}</option>`
                  ).join('')}
                </select>
              </div>
            </div>
            <div id="forma-preview" style="flex:1; display:flex; align-items:center; justify-content:center; background:var(--code-bg); border-radius:var(--radius); min-height:200px; overflow:hidden;">
              ${state.formaPreviewUrl
                ? `<img src="${state.formaPreviewUrl}" style="max-width:100%; max-height:100%; image-rendering:auto;" alt="3D Preview" />`
                : '<div style="color:var(--text-muted); font-size:13px;">Write a Forma-Pipe script and click Build to preview</div>'}
            </div>
          </div>

          ${state.formaExportReady ? `
            <div class="card" style="flex-shrink:0;">
              <div class="card-header">
                <span class="card-title">Export</span>
              </div>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button class="btn btn-sm" data-forma-export="glb">.glb</button>
                <button class="btn btn-sm" data-forma-export="stl">.stl</button>
                <button class="btn btn-sm" data-forma-export="obj">.obj</button>
                <button class="btn btn-sm" data-forma-export="step">.step</button>
                <button class="btn btn-sm" data-forma-export="3mf">.3mf</button>
                <button class="btn btn-sm" id="forma-export-svg">.svg blueprint</button>
              </div>
            </div>
          ` : ''}

          <div class="card" style="flex-shrink:0; max-height:200px; overflow:hidden; display:flex; flex-direction:column;">
            <div class="card-header">
              <span class="card-title">Output</span>
              <button class="btn btn-sm" id="forma-clear-btn">Clear</button>
            </div>
            <pre id="forma-output" style="font-size:11px; overflow:auto; padding:8px; background:var(--code-bg); border-radius:var(--radius); white-space:pre-wrap; word-break:break-word; flex:1; margin:0; color:var(--text-secondary);">${state.formaOutput ? escapeHtml(state.formaOutput) : 'Build output will appear here...'}</pre>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function attachFormaEvents() {
  const editor = document.getElementById('forma-editor') as HTMLTextAreaElement;
  const templateSelect = document.getElementById('forma-template') as HTMLSelectElement;

  editor?.addEventListener('input', () => {
    state.formaCode = editor.value;
  });

  editor?.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = editor.value.substring(0, start) + '  ' + editor.value.substring(end);
      editor.selectionStart = editor.selectionEnd = start + 2;
      state.formaCode = editor.value;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      runEval();
    }
  });

  templateSelect?.addEventListener('change', () => {
    const name = templateSelect.value;
    if (name && TEMPLATES[name]) {
      state.formaCode = TEMPLATES[name];
      renderApp();
    }
    templateSelect.value = '';
  });

  const promptInput = document.getElementById('forma-prompt') as HTMLInputElement;
  promptInput?.addEventListener('input', () => {
    state.formaPrompt = promptInput.value;
  });
  promptInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !state.formaGenerating) {
      e.preventDefault();
      const prompt = state.formaPrompt.trim();
      if (prompt) generateFormaCode(prompt);
    }
  });

  document.getElementById('forma-generate-btn')?.addEventListener('click', () => {
    const prompt = state.formaPrompt.trim();
    if (prompt) generateFormaCode(prompt);
  });

  document.getElementById('forma-run-btn')?.addEventListener('click', () => runEval());

  document.getElementById('forma-view-select')?.addEventListener('change', (e) => {
    handleViewChange((e.target as HTMLSelectElement).value);
  });

  document.querySelectorAll('[data-forma-export]').forEach(btn => {
    btn.addEventListener('click', () => {
      const format = (btn as HTMLElement).dataset.formaExport as 'glb' | 'stl' | 'obj' | 'step' | '3mf';
      handleExport(format);
    });
  });

  document.getElementById('forma-export-svg')?.addEventListener('click', () => handleSvgExport());

  document.getElementById('forma-clear-btn')?.addEventListener('click', () => {
    state.formaOutput = '';
    renderApp();
  });
}
