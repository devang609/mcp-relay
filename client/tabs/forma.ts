import { state, escapeHtml, renderApp } from '../state.js';

type FormaEngine = import('forma-3d').FormaEngine;
type FormaSession = import('forma-3d').FormaSession;

let engine: FormaEngine | null = null;
let session: FormaSession | null = null;
let loading = false;
let loadError = '';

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
