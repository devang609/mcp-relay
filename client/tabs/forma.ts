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

// Three.js state (lazy-loaded)
let threeScene: any = null;
let threeCamera: any = null;
let threeRenderer: any = null;
let threeControls: any = null;
let threeAnimId: number | null = null;
let THREE: any = null;
let GLTFLoader: any = null;
let OrbitControls: any = null;

async function loadThree() {
  if (THREE) return;
  const mod = await import('three');
  THREE = mod;
  const { OrbitControls: OC } = await import('three/examples/jsm/controls/OrbitControls.js');
  OrbitControls = OC;
  const { GLTFLoader: GL } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  GLTFLoader = GL;
}

function disposeThree() {
  if (threeAnimId !== null) cancelAnimationFrame(threeAnimId);
  threeAnimId = null;
  if (threeRenderer) {
    threeRenderer.dispose();
    threeRenderer.domElement.remove();
  }
  threeRenderer = null;
  threeScene = null;
  threeCamera = null;
  threeControls = null;
}

function initThreeScene(container: HTMLElement) {
  if (!THREE) return;
  disposeThree();

  const w = container.clientWidth || 400;
  const h = container.clientHeight || 300;

  threeScene = new THREE.Scene();
  threeScene.background = new THREE.Color(0x1a1a2e);

  threeCamera = new THREE.PerspectiveCamera(45, w / h, 0.01, 100);
  threeCamera.position.set(4, 3, 4);

  threeRenderer = new THREE.WebGLRenderer({ antialias: true });
  threeRenderer.setSize(w, h);
  threeRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  threeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  threeRenderer.toneMappingExposure = 1.2;
  container.innerHTML = '';
  container.appendChild(threeRenderer.domElement);

  threeControls = new OrbitControls(threeCamera, threeRenderer.domElement);
  threeControls.enableDamping = true;
  threeControls.dampingFactor = 0.08;

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
  threeScene.add(ambientLight);
  const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
  dirLight.position.set(5, 8, 5);
  threeScene.add(dirLight);
  const fillLight = new THREE.DirectionalLight(0x8888ff, 0.4);
  fillLight.position.set(-3, 2, -4);
  threeScene.add(fillLight);

  const gridHelper = new THREE.GridHelper(10, 20, 0x444466, 0x2a2a3e);
  threeScene.add(gridHelper);

  function animate() {
    threeAnimId = requestAnimationFrame(animate);
    threeControls.update();
    threeRenderer.render(threeScene, threeCamera);
  }
  animate();

  const resizeObs = new ResizeObserver(() => {
    const nw = container.clientWidth;
    const nh = container.clientHeight;
    if (nw > 0 && nh > 0 && threeCamera && threeRenderer) {
      threeCamera.aspect = nw / nh;
      threeCamera.updateProjectionMatrix();
      threeRenderer.setSize(nw, nh);
    }
  });
  resizeObs.observe(container);
}

async function loadGlbIntoScene(glbBytes: Uint8Array) {
  if (!THREE || !threeScene || !GLTFLoader) return;

  // Remove all user-added objects (keep lights and grid)
  const toRemove: any[] = [];
  for (const child of threeScene.children) {
    if (child.isLight || child.isGridHelper) continue;
    toRemove.push(child);
  }
  toRemove.forEach((obj: any) => {
    obj.traverse((node: any) => {
      if (node.isMesh) {
        node.geometry?.dispose();
        if (Array.isArray(node.material)) node.material.forEach((mat: any) => mat.dispose());
        else node.material?.dispose();
      }
    });
    threeScene.remove(obj);
  });

  const loader = new GLTFLoader();
  const blob = new Blob([glbBytes], { type: 'model/gltf-binary' });
  const url = URL.createObjectURL(blob);

  return new Promise<void>((resolve, reject) => {
    loader.load(url, (gltf: any) => {
      URL.revokeObjectURL(url);

      const model = gltf.scene;
      // Auto-center and scale to fit in a 3-unit box
      const box = new THREE.Box3().setFromObject(model);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z);
      const s = maxDim > 0 ? 3 / maxDim : 1;
      model.scale.setScalar(s);
      const scaledCenter = center.clone().multiplyScalar(s);
      model.position.set(-scaledCenter.x, -scaledCenter.y, -scaledCenter.z);

      model.traverse((child: any) => {
        if (child.isMesh) {
          if (!child.material || (child.material.color && child.material.color.r === 1 && child.material.color.g === 1 && child.material.color.b === 1)) {
            child.material = new THREE.MeshStandardMaterial({
              color: 0x6c8ebf,
              metalness: 0.3,
              roughness: 0.5,
            });
          }
        }
      });

      threeScene.add(model);

      // Frame camera to fit the model
      if (threeCamera && threeControls) {
        threeCamera.position.set(4, 3, 4);
        threeControls.target.set(0, 0, 0);
        threeControls.update();
      }

      resolve();
    }, undefined, (err: any) => {
      URL.revokeObjectURL(url);
      reject(err);
    });
  });
}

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
      content: `You are a 3D modeling assistant. You output ONLY valid Forma-Pipe code — nothing else.

## ACCEPTED FUNCTIONS — EXHAUSTIVE LIST

Primitives: box, cyl, cylinder, prism, cone, frustum, sphere, torus, revolve, arc_tube, tube, extrude2d, pipe, hollow_cyl, loft, sheet, thread, helix, sweep, text3d, text, gear, load, import, bezier, nurbs, bspline
Boolean ops: add, union, cut, sub, diff, intersect
Modifiers: bevel, shell, extrude, inset, subsurf, subdiv, move, translate, rot, rotate, scale, align_z0, align, on, place_on, mat
Session: clearance, section, checkpoint, rollback, undo, units, unit, del, remove, group, inst, instance
Math: sqrt, sin, cos, tan, asin, acos, atan, atan2, abs, deg, rad

THERE ARE NO OTHER FUNCTIONS. Do NOT invent functions like circle(), ring(), polygon(), star(), rect(), line(), arc(), path(), ellipse(), offset(), fillet(), chamfer(), array(), mirror(), pattern(), or any other name not listed above. If you need a circle, use cyl(r, very_small_h). If you need a ring, use torus(). If you need a 2D shape extruded, use extrude2d().

## SYNTAX
- Pipe chains: primitive(args) | modifier(args) | modifier(args)
- Variable assignment: name = expression
- Positioning: cut(shape, at=[(x,y,z), ...])
- Named args: gear(20, module=1.5, h=3, bore=2)

## Forma-Pipe language reference (from engine)
${spec}

## OUTPUT RULES
1. Output ONLY Forma-Pipe code. No markdown, no backticks, no explanations, no comments.
2. Use ONLY functions from the ACCEPTED list above.
3. Keep scripts concise.

## EXAMPLE
User: "a plate with 4 bolt holes"
Output:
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
    const eng = await ensureEngine();
    session = eng.createSession();
    const s = session;
    const obs = s.eval(code, { dialect: 'pipe', strict: true });

    state.formaOutput = obs.text;

    if (obs.ok) {
      const pngView = state.formaView === '3d' ? 'quad' : state.formaView;
      const pngBytes = s.exportScenePngBytes(512, pngView);
      const blob = new Blob([pngBytes], { type: 'image/png' });
      if (state.formaPreviewUrl) URL.revokeObjectURL(state.formaPreviewUrl);
      state.formaPreviewUrl = URL.createObjectURL(blob);
      state.formaExportReady = true;

      // Load into Three.js for interactive 3D
      try {
        await loadThree();
        const container = document.getElementById('forma-3d-canvas');
        if (container) {
          if (!threeRenderer) initThreeScene(container);
          const glbBytes = s.exportSceneBytes('glb');
          await loadGlbIntoScene(glbBytes);
          state.forma3dReady = true;
          state.formaView = '3d';
        }
      } catch (e) {
        console.warn('Three.js load failed, falling back to static preview:', e);
      }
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
  if (view === '3d') return;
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
  'Threaded Bolt': `head = prism(6, 0.7, 1) | scale(1, 1, 0.35) | bevel("top", 0.03)
shaft = cyl(0.3, 2.5) | move(0, 0, -2.5)
tip = cone(0.3, 0, 0.3) | move(0, 0, -2.8)
add(head, shaft)
add(head, tip)`,
  'Gear Train': `g1 = gear(24, module=0.4, h=0.5, bore=0.4)
axle1 = cyl(0.2, 1) | move(0, 0, -0.25)
g2 = gear(16, module=0.4, h=0.5, bore=0.3) | move(1.6, 0, 0)
axle2 = cyl(0.15, 1) | move(1.6, 0, -0.25)
plate = box(5, 2.5, 0.15) | move(0.8, 0, -0.5) | bevel("all", 0.05)
add(g1, axle1)
add(g1, g2)
add(g1, axle2)
add(g1, plate)`,
  'Enclosure': `body = box(5, 3.5, 1.5) | shell(0.12, true) | bevel("all", 0.08)
boss = cyl(0.35, 1.3) | cut(cyl(0.12, 1.5))
cut(body, boss, at=[(-2,-1.3,0), (-2,1.3,0), (2,-1.3,0), (2,1.3,0)])
slot = box(1.5, 0.15, 0.8) | move(0, -1.75, 0.3)
port = cyl(0.3, 0.5) | rot(90, 0, 0) | move(1.5, -1.75, 0.5)
usb = box(0.5, 0.5, 0.2) | move(-1, -1.75, 0.4)
cut(body, slot)
cut(body, port)
cut(body, usb)`,
  'Chess Rook': `base = cyl(1.2, 0.25) | bevel("all", 0.03)
collar = cyl(1, 0.15) | move(0, 0, 0.25)
stem = cyl(0.7, 1.8) | move(0, 0, 0.4)
rim = cyl(0.9, 0.15) | move(0, 0, 2.2)
crown = cyl(0.9, 0.5) | move(0, 0, 2.35) | shell(0.12, true)
notch1 = box(0.15, 2.5, 0.25) | move(0, 0, 2.6)
notch2 = box(2.5, 0.15, 0.25) | move(0, 0, 2.6)
add(base, collar)
add(base, stem)
add(base, rim)
add(base, crown)
cut(base, notch1)
cut(base, notch2)`,
  'Pipe Fitting': `main = hollow_cyl(0.8, 0.65, 4) | bevel("all", 0.03)
branch = hollow_cyl(0.5, 0.38, 1.5) | rot(90, 0, 0) | move(0, 0, 2)
f1 = cyl(1.1, 0.15) | cut(cyl(0.65, 0.3))
f1 = f1 | cut(cyl(0.1, 0.3), at=[(0.9,0,0), (-0.9,0,0), (0,0.9,0), (0,-0.9,0)])
f2 = cyl(1.1, 0.15) | cut(cyl(0.65, 0.3)) | move(0, 0, 4)
f2 = f2 | cut(cyl(0.1, 0.3), at=[(0.9,0,4), (-0.9,0,4), (0,0.9,4), (0,-0.9,4)])
add(main, branch)
add(main, f1)
add(main, f2)`,
  'Dice': `body = box(2, 2, 2) | bevel("all", 0.12)
pip = sphere(0.12)
cut(body, pip, at=[(0,0,1.01)])
cut(body, pip, at=[(-0.35,0.35,-1.01), (0.35,-0.35,-1.01)])
cut(body, pip, at=[(-0.35,1.01,-0.35), (0,1.01,0), (0.35,1.01,0.35)])`,
  'Castle Tower': `wall = hollow_cyl(2, 1.6, 4)
m = box(0.4, 0.3, 0.5)
add(wall, m, at=[(2,0,4), (-2,0,4), (0,2,4), (0,-2,4), (1.4,1.4,4), (-1.4,1.4,4), (1.4,-1.4,4), (-1.4,-1.4,4)])`,
  'Motor Housing': `body = cyl(1.5, 3) | bevel("all", 0.05)
shaft = cyl(0.3, 1.5) | move(0, 0, 3)
mount = box(3.2, 3.2, 0.2) | cut(cyl(1.5, 0.5))
bolt = cyl(0.15, 0.4)
cut(mount, bolt, at=[(-1.3,-1.3,0), (-1.3,1.3,0), (1.3,-1.3,0), (1.3,1.3,0)])
add(body, shaft)
add(body, mount)`,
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
            ${!isModelLoaded() && !state.cloudMode ? '<div style="font-size:11px; color:var(--text-muted); margin-top:4px;">AI generation needs a model or a cloud API key. <button class="btn btn-sm" data-goto-llm>Set up on LLM tab</button></div>' : ''}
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
                <button class="btn btn-primary btn-sm" id="forma-run-btn" ${busy ? 'disabled' : ''}>${loading ? 'Loading Engine...' : state.formaRunning ? 'Building...' : 'Build'}</button>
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
              <div style="display:flex; gap:6px; align-items:center;">
                ${state.formaExportReady ? `
                  <button class="btn btn-sm ${state.formaView === '3d' ? 'btn-primary' : ''}" id="forma-view-3d" style="font-size:10px; padding:2px 8px;">3D</button>
                  <button class="btn btn-sm ${state.formaView !== '3d' ? 'btn-primary' : ''}" id="forma-view-static" style="font-size:10px; padding:2px 8px;">Static</button>
                ` : ''}
                ${state.formaView !== '3d' ? `
                  <select id="forma-view-select" class="input-field" style="font-size:11px; width:auto; padding:2px 6px;">
                    ${views.map(v =>
                      `<option value="${v}" ${v === state.formaView ? 'selected' : ''}>${v}</option>`
                    ).join('')}
                  </select>
                ` : ''}
              </div>
            </div>
            <div id="forma-3d-canvas" style="flex:1; display:${state.formaView === '3d' ? 'block' : 'none'}; background:var(--code-bg); border-radius:var(--radius); min-height:200px; overflow:hidden;"></div>
            <div id="forma-preview" style="flex:1; display:${state.formaView === '3d' ? 'none' : 'flex'}; align-items:center; justify-content:center; background:var(--code-bg); border-radius:var(--radius); min-height:200px; overflow:hidden;">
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
      runEval();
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

  document.getElementById('forma-view-3d')?.addEventListener('click', () => {
    state.formaView = '3d';
    renderApp();
  });

  document.getElementById('forma-view-static')?.addEventListener('click', () => {
    state.formaView = 'quad';
    renderApp();
  });

  // Re-attach Three.js canvas after re-render if 3D view is active
  if (state.formaView === '3d' && state.forma3dReady && threeRenderer) {
    const container = document.getElementById('forma-3d-canvas');
    if (container && !container.contains(threeRenderer.domElement)) {
      container.innerHTML = '';
      container.appendChild(threeRenderer.domElement);
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        threeCamera.aspect = w / h;
        threeCamera.updateProjectionMatrix();
        threeRenderer.setSize(w, h);
      }
    }
  }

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
