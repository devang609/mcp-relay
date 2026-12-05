/**
 * LiteRT-LM engine — wraps Google's @litert-lm/core SDK (WebGPU).
 * Loaded dynamically from CDN so the initial bundle stays small.
 */

import type { ModelLoadProgress, ProgressCallback, CompletionResult, ChatMessage } from './webllm-engine.js';

let Engine: any = null;
let engine: any = null;
let loadedModelId: string | null = null;

async function ensureSDK(): Promise<void> {
  if (!Engine) {
    // @ts-ignore — CDN module, no types
    const mod = await import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/@litert-lm/core@0.20.0/+esm');
    Engine = mod.Engine;
  }
}

async function loadFromCache(cacheName: string, url: string): Promise<Blob | null> {
  try {
    const cache = await caches.open(cacheName);
    const resp = await cache.match(url);
    if (resp) return resp.blob();
  } catch { /* Cache API unavailable (private browsing, etc.) */ }
  return null;
}

function saveToCache(cacheName: string, url: string, blob: Blob): void {
  try {
    caches.open(cacheName).then(cache => {
      cache.put(url, new Response(blob, {
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(blob.size) },
      }));
    });
  } catch { /* non-fatal */ }
}

export interface LiteRTModelConfig {
  hfRepo: string;
  /** Direct URL to the .litertlm weights file for progress-tracked download */
  weightsUrl: string;
  maxTokens: number;
  contextWindow: number;
  /** Expected download size in bytes (for progress display) */
  expectedBytes: number;
}

export const LITERT_MODELS: Record<string, LiteRTModelConfig> = {
  'gemma-4-e2b-it-int4': {
    hfRepo: 'hf://litert-community/gemma-4-E2B-it-litert-lm',
    weightsUrl: 'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it-gpu.litertlm',
    maxTokens: 1024,
    contextWindow: 8192,
    expectedBytes: 2_400_000_000,
  },
  'gemma-4-e4b-it-int4': {
    hfRepo: 'hf://litert-community/gemma-4-E4B-it-litert-lm',
    weightsUrl: 'https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it-gpu.litertlm',
    maxTokens: 1024,
    contextWindow: 8192,
    expectedBytes: 2_400_000_000,
  },
};

export async function loadLiteRTModel(
  modelId: string,
  onProgress: ProgressCallback,
): Promise<void> {
  const config = LITERT_MODELS[modelId];
  if (!config) {
    throw new Error(`Unknown LiteRT model: ${modelId}. Available: ${Object.keys(LITERT_MODELS).join(', ')}`);
  }

  if (engine && loadedModelId === modelId) {
    onProgress({ stage: 'ready', progress: 100, text: 'Model already loaded' });
    return;
  }

  if (engine) {
    try { await engine.delete(); } catch { /* ok */ }
    engine = null;
    loadedModelId = null;
  }

  onProgress({ stage: 'downloading', progress: 3, text: 'Loading LiteRT-LM runtime...' });
  await ensureSDK();

  const CACHE_NAME = 'litert-model-weights';
  let blob: Blob;

  // Check Cache API for previously downloaded weights
  const cached = await loadFromCache(CACHE_NAME, config.weightsUrl);
  if (cached) {
    const sizeMB = (cached.size / (1024 * 1024)).toFixed(0);
    onProgress({ stage: 'downloading', progress: 85, text: `Loaded ${sizeMB} MB from cache` });
    blob = cached;
  } else {
    onProgress({ stage: 'downloading', progress: 5, text: 'Connecting to model server...' });
    const startTime = performance.now();
    const resp = await fetch(config.weightsUrl);
    if (!resp.ok) throw new Error(`Model download failed: ${resp.status}`);

    const totalBytes = parseInt(resp.headers.get('content-length') || '0', 10) || config.expectedBytes;
    const reader = resp.body!.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loadedBytes += value.byteLength;

      const elapsed = (performance.now() - startTime) / 1000;
      const pct = totalBytes > 0 ? Math.min((loadedBytes / totalBytes) * 80, 80) : 0;
      const loadedMB = (loadedBytes / (1024 * 1024)).toFixed(1);
      const totalMB = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(0) : '?';
      const speed = elapsed > 0 ? (loadedBytes / (1024 * 1024) / elapsed).toFixed(1) : '0';
      const eta = totalBytes > 0 && elapsed > 0
        ? Math.round((totalBytes - loadedBytes) / (loadedBytes / elapsed))
        : 0;
      const etaStr = eta > 60 ? `${Math.floor(eta / 60)}m ${eta % 60}s` : `${eta}s`;

      onProgress({
        stage: 'downloading',
        progress: 5 + Math.round(pct),
        text: `${loadedMB} / ${totalMB} MB · ${speed} MB/s · ${etaStr} remaining`,
        bytesLoaded: loadedBytes,
        bytesTotal: totalBytes,
      });
    }

    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
    const totalMB = (loadedBytes / (1024 * 1024)).toFixed(0);
    onProgress({ stage: 'compiling', progress: 87, text: `Downloaded ${totalMB} MB in ${elapsed}s — initializing engine...` });

    blob = new Blob(chunks);
    saveToCache(CACHE_NAME, config.weightsUrl, blob);
  }
  engine = await Engine.create({
    model: blob,
    mainExecutorSettings: { maxNumTokens: config.contextWindow },
  });

  loadedModelId = modelId;

  // Warm-up
  onProgress({ stage: 'warming-up', progress: 95, text: 'Warm-up inference (compiling shaders)...' });
  try {
    const conv = await engine.createConversation({
      sessionConfig: { maxOutputTokens: 10 },
    });
    await conv.sendMessage('Hi');
  } catch { /* warm-up failure non-fatal */ }

  onProgress({ stage: 'ready', progress: 100, text: 'Model ready' });
}

export async function liteRTGenerate(
  messages: ChatMessage[],
  options?: { maxTokens?: number; temperature?: number },
): Promise<CompletionResult> {
  if (!engine) throw new Error('LiteRT model not loaded');

  const systemMsgs = messages.filter(m => m.role === 'system');
  const userMsgs = messages.filter(m => m.role !== 'system');

  const conv = await engine.createConversation({
    preface: systemMsgs.length > 0 ? {
      messages: systemMsgs.map(m => ({ role: 'system', content: m.content || '' })),
    } : undefined,
    sessionConfig: {
      maxOutputTokens: options?.maxTokens || 1024,
      samplerParams: {
        type: 'TOP_P',
        temperature: options?.temperature ?? 0.3,
        p: 0.95,
        k: 40,
      },
    },
  });

  // Replay conversation history, then send the last user message
  const lastUserMsg = userMsgs[userMsgs.length - 1];
  for (const msg of userMsgs.slice(0, -1)) {
    if (msg.role === 'user') {
      await conv.sendMessage(msg.content || '');
    }
  }

  const response = await conv.sendMessage(lastUserMsg?.content || '');
  const text = response?.content?.[0]?.text || '';

  const promptTokens = messages.reduce((n, m) => n + Math.ceil((m.content?.length || 0) / 4), 0);
  const completionTokens = Math.ceil(text.length / 4);

  return {
    content: text || null,
    toolCalls: [],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
    },
  };
}

export async function liteRTGenerateStream(
  messages: ChatMessage[],
  onToken: (token: string) => void,
  options?: { maxTokens?: number; temperature?: number },
): Promise<CompletionResult> {
  if (!engine) throw new Error('LiteRT model not loaded');

  const systemMsgs = messages.filter(m => m.role === 'system');
  const userMsgs = messages.filter(m => m.role !== 'system');

  const conv = await engine.createConversation({
    preface: systemMsgs.length > 0 ? {
      messages: systemMsgs.map(m => ({ role: 'system', content: m.content || '' })),
    } : undefined,
    sessionConfig: {
      maxOutputTokens: options?.maxTokens || 1024,
      samplerParams: {
        type: 'TOP_P',
        temperature: options?.temperature ?? 0.3,
        p: 0.95,
        k: 40,
      },
    },
  });

  // Replay history
  for (const msg of userMsgs.slice(0, -1)) {
    if (msg.role === 'user') {
      await conv.sendMessage(msg.content || '');
    }
  }

  const lastUserMsg = userMsgs[userMsgs.length - 1];
  const stream = conv.sendMessageStreaming(lastUserMsg?.content || '');

  let content = '';
  for await (const chunk of stream) {
    if (chunk?.content) {
      for (const item of chunk.content) {
        if (item.type === 'text' && item.text) {
          content += item.text;
          onToken(item.text);
        }
      }
    }
  }

  const promptTokens = messages.reduce((n, m) => n + Math.ceil((m.content?.length || 0) / 4), 0);
  const completionTokens = Math.ceil(content.length / 4);

  return {
    content: content || null,
    toolCalls: [],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
    },
  };
}

export function isLiteRTLoaded(): boolean {
  return engine !== null;
}

export function getLiteRTModelId(): string | null {
  return loadedModelId;
}

export async function unloadLiteRT(): Promise<void> {
  if (engine) {
    try { await engine.delete(); } catch { /* ok */ }
    engine = null;
    loadedModelId = null;

    // Force GPU memory release — engine.delete() leaves WebGPU buffers
    // alive until GC.  Requesting (and immediately destroying) a fresh
    // device makes the adapter reclaim the old one's memory.
    try {
      const adapter = await navigator.gpu?.requestAdapter();
      if (adapter) {
        const tmpDevice = await adapter.requestDevice();
        tmpDevice.destroy();
      }
    } catch { /* best-effort */ }
  }
}
