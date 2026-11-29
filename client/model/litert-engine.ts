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

export interface LiteRTModelConfig {
  hfRepo: string;
  maxTokens: number;
  contextWindow: number;
}

export const LITERT_MODELS: Record<string, LiteRTModelConfig> = {
  'gemma-4-e2b-it-int4': {
    hfRepo: 'hf://litert-community/gemma-4-E2B-it-litert-lm',
    maxTokens: 1024,
    contextWindow: 8192,
  },
  'gemma-4-e4b-it-int4': {
    hfRepo: 'hf://litert-community/gemma-4-E4B-it-litert-lm',
    maxTokens: 1024,
    contextWindow: 8192,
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

  onProgress({ stage: 'downloading', progress: 5, text: 'Loading LiteRT-LM runtime...' });
  await ensureSDK();

  onProgress({ stage: 'downloading', progress: 15, text: 'Downloading model weights (this may take a while)...' });

  engine = await Engine.create({
    model: config.hfRepo,
    mainExecutorSettings: { maxNumTokens: config.contextWindow },
  });

  loadedModelId = modelId;

  // Warm-up
  onProgress({ stage: 'warming-up', progress: 90, text: 'Warm-up inference...' });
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
  }
}
