import { state, escapeHtml, renderApp } from '../state.js';
import { unloadModel, isModelLoaded } from '../model/webllm-engine.js';

type WebSRInstance = import('@websr/websr').default;

let websr: WebSRInstance | null = null;
let gpuDevice: GPUDevice | null = null;

const NETWORKS: Record<string, { label: string; scale: number; desc: string; weightsUrl: string; format: 'bin' | 'json' }> = {
  'websr/cnn-xs':     { label: 'CNN XS (fastest)',   scale: 2, desc: '~1.4k params, real-time on integrated GPU', weightsUrl: 'https://cdn.jsdelivr.net/gh/sb2702/websr@v0.1.0/weights/websr/cnn-xs.bin', format: 'bin' },
  'websr/cnn-s':      { label: 'CNN Small',          scale: 2, desc: '8-channel CNN, good quality/speed balance', weightsUrl: 'https://cdn.jsdelivr.net/gh/sb2702/websr@v0.1.0/weights/websr/cnn-s.bin', format: 'bin' },
  'websr/cnn-m':      { label: 'CNN Medium',         scale: 2, desc: '16-channel CNN, higher quality',           weightsUrl: 'https://cdn.jsdelivr.net/gh/sb2702/websr@v0.1.0/weights/websr/cnn-m.bin', format: 'bin' },
  'websr/cnn-l':      { label: 'CNN Large',          scale: 2, desc: '28-channel CNN, best CNN quality',         weightsUrl: 'https://cdn.jsdelivr.net/gh/sb2702/websr@v0.1.0/weights/websr/cnn-l.bin', format: 'bin' },
  'realesrgan/x4v3':  { label: 'Real-ESRGAN 4×',     scale: 4, desc: '64-channel, heaviest, best quality',       weightsUrl: 'https://cdn.jsdelivr.net/gh/sb2702/websr@v0.1.0/weights/realesrgan/x4v3.bin', format: 'bin' },
};

const WEIGHTS_CACHE = 'websr-weights';

async function cachedFetchWeights(url: string): Promise<ArrayBuffer> {
  try {
    const cache = await caches.open(WEIGHTS_CACHE);
    const cached = await cache.match(url);
    if (cached) return cached.arrayBuffer();
    const resp = await fetch(url);
    const buf = resp.clone().arrayBuffer();
    cache.put(url, resp).catch(() => {});
    return buf;
  } catch {
    return (await fetch(url)).arrayBuffer();
  }
}

async function initGPU(): Promise<GPUDevice | null> {
  const WebSR = (await import('@websr/websr')).default;
  const device = await WebSR.initWebGPU();
  if (!device) return null;
  gpuDevice = device;
  return device;
}

async function processVideo(file: File) {
  state.upscalerStatus = 'loading';
  state.upscalerProgress = 0;
  state.upscalerFramesDone = 0;
  state.upscalerFramesTotal = 0;
  state.upscalerError = '';
  state.upscalerOutputUrl = '';
  state.upscalerInputName = file.name;

  // Lock GPU — unload LLM if loaded
  if (isModelLoaded()) {
    state.gpuLocked = true;
    renderApp();
    await unloadModel();
  }
  state.gpuLocked = true;
  renderApp();

  try {
    const WebSR = (await import('@websr/websr')).default;

    const networkKey = state.upscalerNetwork;
    const networkInfo = NETWORKS[networkKey];
    if (!networkInfo) throw new Error(`Unknown network: ${networkKey}`);

    // Fetch weights
    const weightsBuf = await cachedFetchWeights(networkInfo.weightsUrl);
    const weights = WebSR.parseBinaryWeights(weightsBuf);

    // Create video element to decode
    const videoUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.src = videoUrl;
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Failed to load video'));
    });

    const srcW = video.videoWidth;
    const srcH = video.videoHeight;
    const scale = networkInfo.scale;
    const outW = srcW * scale;
    const outH = srcH * scale;
    const fps = 30;
    const duration = video.duration;
    const totalFrames = Math.ceil(duration * fps);
    state.upscalerFramesTotal = totalFrames;

    // Create output canvas
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;

    // Init WebSR — fresh GPU device each run
    if (websr) { await websr.destroy(); websr = null; gpuDevice = null; }
    const freshGpu = await initGPU();
    if (!freshGpu) throw new Error('WebGPU reinitialization failed');

    websr = new WebSR({
      network_name: networkKey as any,
      weights,
      gpu: freshGpu,
      canvas,
      resolution: { width: srcW, height: srcH },
    });

    state.upscalerStatus = 'processing';
    renderApp();

    // Process frames using canvas capture and MediaRecorder
    const stream = canvas.captureStream(0);
    const mediaRecorder = new MediaRecorder(stream, {
      mimeType: 'video/webm;codecs=vp9',
      videoBitsPerSecond: 8_000_000,
    });
    const chunks: Blob[] = [];
    mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

    const recordingDone = new Promise<Blob>((resolve) => {
      mediaRecorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    });
    mediaRecorder.start();

    // Seek frame by frame
    for (let i = 0; i < totalFrames; i++) {
      const time = i / fps;
      video.currentTime = time;
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
      });

      await websr!.render(video);

      // Capture frame
      const track = stream.getVideoTracks()[0] as any;
      if (track.requestFrame) track.requestFrame();

      state.upscalerFramesDone = i + 1;
      state.upscalerProgress = Math.round(((i + 1) / totalFrames) * 100);

      // Update UI every 5 frames
      if (i % 5 === 0 || i === totalFrames - 1) {
        const progressEl = document.getElementById('upscaler-progress-fill') as HTMLElement;
        const textEl = document.getElementById('upscaler-progress-text');
        if (progressEl) progressEl.style.width = `${state.upscalerProgress}%`;
        if (textEl) textEl.textContent = `Frame ${state.upscalerFramesDone} / ${state.upscalerFramesTotal} (${state.upscalerProgress}%)`;
      }

      // Yield to UI
      await new Promise(r => setTimeout(r, 0));
    }

    mediaRecorder.stop();
    const blob = await recordingDone;

    if (state.upscalerOutputUrl) URL.revokeObjectURL(state.upscalerOutputUrl);
    state.upscalerOutputUrl = URL.createObjectURL(blob);
    state.upscalerStatus = 'done';
    URL.revokeObjectURL(videoUrl);
  } catch (err) {
    state.upscalerStatus = 'error';
    state.upscalerError = err instanceof Error ? err.message : String(err);
  }

  state.gpuLocked = false;
  renderApp();
}

async function processImage(file: File) {
  state.upscalerStatus = 'loading';
  state.upscalerProgress = 0;
  state.upscalerError = '';
  state.upscalerOutputUrl = '';
  state.upscalerInputName = file.name;
  state.upscalerFramesDone = 0;
  state.upscalerFramesTotal = 1;

  if (isModelLoaded()) {
    state.gpuLocked = true;
    renderApp();
    await unloadModel();
  }
  state.gpuLocked = true;
  renderApp();

  try {
    const WebSR = (await import('@websr/websr')).default;

    const networkKey = state.upscalerNetwork;
    const networkInfo = NETWORKS[networkKey];
    if (!networkInfo) throw new Error(`Unknown network: ${networkKey}`);

    const weightsBuf = await cachedFetchWeights(networkInfo.weightsUrl);
    const weights = WebSR.parseBinaryWeights(weightsBuf);

    const img = new Image();
    img.src = URL.createObjectURL(file);
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Failed to load image'));
    });

    const scale = networkInfo.scale;
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth * scale;
    canvas.height = img.naturalHeight * scale;

    if (websr) { await websr.destroy(); websr = null; gpuDevice = null; }
    const freshGpu = await initGPU();
    if (!freshGpu) throw new Error('WebGPU reinitialization failed');

    websr = new WebSR({
      network_name: networkKey as any,
      weights,
      gpu: freshGpu,
      canvas,
    });

    state.upscalerStatus = 'processing';
    renderApp();

    await websr!.render(img, (done, total) => {
      state.upscalerProgress = Math.round((done / total) * 100);
      const progressEl = document.getElementById('upscaler-progress-fill') as HTMLElement;
      if (progressEl) progressEl.style.width = `${state.upscalerProgress}%`;
    });

    // Read pixels from WebGPU canvas before it's lost
    const readCanvas = document.createElement('canvas');
    readCanvas.width = canvas.width;
    readCanvas.height = canvas.height;
    const ctx2d = readCanvas.getContext('2d')!;
    ctx2d.drawImage(canvas, 0, 0);
    const blob = await new Promise<Blob>((resolve) => {
      readCanvas.toBlob((b) => resolve(b!), 'image/png');
    });

    if (state.upscalerOutputUrl) URL.revokeObjectURL(state.upscalerOutputUrl);
    state.upscalerOutputUrl = URL.createObjectURL(blob);
    state.upscalerFramesDone = 1;
    state.upscalerProgress = 100;
    state.upscalerStatus = 'done';
    URL.revokeObjectURL(img.src);
  } catch (err) {
    state.upscalerStatus = 'error';
    state.upscalerError = err instanceof Error ? err.message : String(err);
  }

  state.gpuLocked = false;
  renderApp();
}

function handleFile(file: File) {
  if (file.type.startsWith('video/')) {
    processVideo(file);
  } else if (file.type.startsWith('image/')) {
    processImage(file);
  } else {
    state.upscalerError = 'Unsupported file type. Drop a video or image.';
    renderApp();
  }
}

function downloadResult() {
  if (!state.upscalerOutputUrl) return;
  const ext = state.upscalerInputName.match(/\.(mp4|webm|mov|avi|mkv)$/i) ? '.webm' : '.png';
  const name = state.upscalerInputName.replace(/\.[^.]+$/, '') + `-upscaled${ext}`;
  const a = document.createElement('a');
  a.href = state.upscalerOutputUrl;
  a.download = name;
  a.click();
}

export function renderUpscaler(): string {
  const isProcessing = state.upscalerStatus === 'processing' || state.upscalerStatus === 'loading';

  return `
    <div style="display:flex; flex-direction:column; gap:12px; padding:24px; flex:1; min-height:0; overflow:auto;">
      <div class="card" style="flex-shrink:0;">
        <div class="card-header">
          <span class="card-title">AI Video & Image Upscaler</span>
          <span style="font-size:11px; color:var(--text-muted);">WebGPU · 100% Local</span>
        </div>
        <div style="font-size:12px; color:var(--text-secondary);">
          Upscale videos and images using AI neural networks. Everything runs on your GPU via WebGPU — nothing leaves your device.
          ${state.gpuLocked ? '<div style="margin-top:6px; padding:6px 10px; background:var(--warning-bg, rgba(255,180,0,0.1)); border-radius:var(--radius); color:var(--warning, #f0b020); font-size:11px;">GPU locked for upscaling — other tabs disabled until complete</div>' : ''}
        </div>
      </div>

      <div style="display:flex; gap:16px; flex:1; min-height:0;">
        <!-- Controls -->
        <div style="flex:1; display:flex; flex-direction:column; gap:12px; min-width:0;">
          <div class="card">
            <div class="card-header">
              <span class="card-title">Settings</span>
            </div>
            <div style="display:flex; flex-direction:column; gap:10px;">
              <div>
                <label style="font-size:11px; color:var(--text-muted); display:block; margin-bottom:4px;">Network</label>
                <select id="upscaler-network" class="input-field" ${isProcessing ? 'disabled' : ''}>
                  ${Object.entries(NETWORKS).map(([key, info]) =>
                    `<option value="${key}" ${key === state.upscalerNetwork ? 'selected' : ''}>${escapeHtml(info.label)} (${info.scale}×)</option>`
                  ).join('')}
                </select>
              </div>
              <div style="font-size:11px; color:var(--text-muted);">
                ${escapeHtml(NETWORKS[state.upscalerNetwork]?.desc || '')}
              </div>
            </div>
          </div>

          <div class="card" style="flex:1;">
            <div class="card-header">
              <span class="card-title">Input</span>
            </div>
            <div id="upscaler-dropzone" style="flex:1; display:flex; align-items:center; justify-content:center; border:2px dashed var(--border); border-radius:var(--radius); min-height:150px; cursor:pointer; transition:border-color 0.2s;" ${isProcessing ? '' : ''}>
              ${state.upscalerInputName && isProcessing
                ? `<div style="text-align:center; color:var(--text-secondary);">
                    <div style="font-size:13px; margin-bottom:4px;">${escapeHtml(state.upscalerInputName)}</div>
                    <div style="font-size:11px;">Processing...</div>
                  </div>`
                : state.upscalerInputName && state.upscalerStatus === 'done'
                  ? `<div style="text-align:center; color:var(--success);">
                      <div style="font-size:13px; margin-bottom:4px;">${escapeHtml(state.upscalerInputName)}</div>
                      <div style="font-size:11px;">Complete! Drop another file to start over.</div>
                    </div>`
                  : `<div style="text-align:center; color:var(--text-muted);">
                      <div style="font-size:24px; margin-bottom:8px;">📁</div>
                      <div style="font-size:13px;">Drop a video or image here</div>
                      <div style="font-size:11px; margin-top:4px;">or click to browse</div>
                    </div>`
              }
            </div>
            <input type="file" id="upscaler-file-input" accept="video/*,image/*" style="display:none;" />
          </div>
        </div>

        <!-- Output -->
        <div style="flex:1; display:flex; flex-direction:column; gap:12px; min-width:0;">
          ${isProcessing ? `
            <div class="card">
              <div class="card-header">
                <span class="card-title">${state.upscalerStatus === 'loading' ? 'Loading model...' : 'Upscaling'}</span>
                <span style="font-size:11px; color:var(--accent);">${state.upscalerProgress}%</span>
              </div>
              <div style="background:var(--code-bg); border-radius:var(--radius); height:8px; overflow:hidden;">
                <div id="upscaler-progress-fill" style="height:100%; background:var(--accent); transition:width 0.2s; width:${state.upscalerProgress}%;"></div>
              </div>
              <div id="upscaler-progress-text" style="font-size:11px; color:var(--text-muted); margin-top:6px;">
                ${state.upscalerFramesTotal > 1
                  ? `Frame ${state.upscalerFramesDone} / ${state.upscalerFramesTotal}`
                  : state.upscalerStatus === 'loading' ? 'Downloading weights & initializing GPU...' : 'Processing...'}
              </div>
            </div>
          ` : ''}

          ${state.upscalerStatus === 'done' ? `
            <div class="card" style="flex:1; display:flex; flex-direction:column;">
              <div class="card-header">
                <span class="card-title">Result</span>
                <button class="btn btn-primary btn-sm" id="upscaler-download">Download</button>
              </div>
              <div style="flex:1; display:flex; align-items:center; justify-content:center; background:var(--code-bg); border-radius:var(--radius); overflow:hidden; min-height:200px;">
                ${state.upscalerOutputUrl
                  ? (state.upscalerInputName.match(/\.(mp4|webm|mov|avi|mkv)$/i)
                      ? `<video src="${state.upscalerOutputUrl}" controls style="max-width:100%; max-height:100%;" autoplay loop muted></video>`
                      : `<img src="${state.upscalerOutputUrl}" style="max-width:100%; max-height:100%;" alt="Upscaled" />`)
                  : ''}
              </div>
            </div>
          ` : ''}

          ${state.upscalerStatus === 'error' ? `
            <div class="card">
              <div class="card-header">
                <span class="card-title" style="color:var(--error);">Error</span>
              </div>
              <div style="font-size:12px; color:var(--error);">${escapeHtml(state.upscalerError)}</div>
            </div>
          ` : ''}

          ${state.upscalerStatus === 'idle' ? `
            <div class="card" style="flex:1; display:flex; flex-direction:column;">
              <div class="card-header">
                <span class="card-title">Output</span>
              </div>
              <div style="flex:1; display:flex; align-items:center; justify-content:center; color:var(--text-muted); font-size:13px;">
                Drop a file to start upscaling
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    </div>
  `;
}

async function snatchGPU() {
  if (state.gpuLocked) return;
  if (isModelLoaded()) {
    state.gpuLocked = true;
    renderApp();
    await unloadModel();
  }
  state.gpuLocked = true;

  // Auto-select fastest network for integrated/low-end GPUs (< 4GB VRAM)
  if (state.gpuCaps && state.gpuCaps.estimatedVRAM < 4096 && state.upscalerNetwork !== 'websr/cnn-xs') {
    state.upscalerNetwork = 'websr/cnn-xs';
  }

  renderApp();
}

export function attachUpscalerEvents() {
  snatchGPU();

  const dropzone = document.getElementById('upscaler-dropzone');
  const fileInput = document.getElementById('upscaler-file-input') as HTMLInputElement;
  const isProcessing = state.upscalerStatus === 'processing' || state.upscalerStatus === 'loading';

  dropzone?.addEventListener('click', () => {
    if (!isProcessing) fileInput?.click();
  });

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (!isProcessing) (dropzone as HTMLElement).style.borderColor = 'var(--accent)';
  });

  dropzone?.addEventListener('dragleave', () => {
    (dropzone as HTMLElement).style.borderColor = 'var(--border)';
  });

  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    (dropzone as HTMLElement).style.borderColor = 'var(--border)';
    if (isProcessing) return;
    const file = (e as DragEvent).dataTransfer?.files[0];
    if (file) handleFile(file);
  });

  fileInput?.addEventListener('change', () => {
    if (isProcessing) return;
    const file = fileInput.files?.[0];
    if (file) handleFile(file);
    fileInput.value = '';
  });

  document.getElementById('upscaler-network')?.addEventListener('change', (e) => {
    state.upscalerNetwork = (e.target as HTMLSelectElement).value;
    renderApp();
  });

  document.getElementById('upscaler-download')?.addEventListener('click', downloadResult);
}
