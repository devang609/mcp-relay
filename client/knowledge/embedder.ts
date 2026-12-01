/**
 * Embedding engine — loads a small model via Transformers.js from CDN.
 * Uses all-MiniLM-L6-v2 (~23MB), 384-dim embeddings.
 */

let pipeline: any = null;
let embedder: any = null;
let loading = false;

export type EmbedderStatus = 'idle' | 'loading' | 'ready' | 'error';
let _status: EmbedderStatus = 'idle';
let _progress = '';
let _onStatusChange: (() => void) | null = null;

export function getEmbedderStatus(): { status: EmbedderStatus; progress: string } {
  return { status: _status, progress: _progress };
}

export function onEmbedderStatusChange(fn: () => void): void {
  _onStatusChange = fn;
}

function setStatus(status: EmbedderStatus, progress = '') {
  _status = status;
  _progress = progress;
  _onStatusChange?.();
}

export async function ensureEmbedder(): Promise<void> {
  if (embedder) return;
  if (loading) {
    while (!embedder) await new Promise(r => setTimeout(r, 100));
    return;
  }

  loading = true;
  setStatus('loading', 'Loading embedding model...');

  try {
    if (!pipeline) {
      // @ts-ignore — CDN module
      const mod = await import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/+esm');
      pipeline = mod.pipeline;
      // Use WASM backend (small model, fast enough)
      mod.env.allowLocalModels = false;
    }

    // Prefer WebGPU (much faster), fall back to WASM
    const hasWebGPU = !!navigator.gpu;
    setStatus('loading', `Downloading all-MiniLM-L6-v2 (~23MB) [${hasWebGPU ? 'WebGPU' : 'WASM'}]...`);
    embedder = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
      device: hasWebGPU ? 'webgpu' : 'wasm',
      progress_callback: (p: any) => {
        if (p.status === 'progress' && p.progress) {
          setStatus('loading', `Downloading embedding model: ${Math.round(p.progress)}%`);
        }
      },
    });
    setStatus('ready', 'Embedding model ready');
  } catch (err) {
    setStatus('error', `Failed to load embedding model: ${err instanceof Error ? err.message : String(err)}`);
    loading = false;
    throw err;
  }
}

export async function embed(text: string): Promise<Float32Array> {
  await ensureEmbedder();
  const output = await embedder(text, { pooling: 'mean', normalize: true });
  return new Float32Array(output.data);
}

export async function embedBatch(texts: string[], onChunkProgress?: (done: number, total: number) => void): Promise<Float32Array[]> {
  await ensureEmbedder();
  const results: Float32Array[] = [];
  for (let i = 0; i < texts.length; i++) {
    const output = await embedder(texts[i], { pooling: 'mean', normalize: true });
    results.push(new Float32Array(output.data));
    onChunkProgress?.(i + 1, texts.length);
    // Yield to event loop every 5 chunks so UI stays responsive
    if (i % 5 === 4) await new Promise(r => setTimeout(r, 0));
  }
  return results;
}
