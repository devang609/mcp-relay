/**
 * LiteRT-LM engine — wraps Google's MediaPipe LLM Inference API (WebGPU).
 * Loaded dynamically by webllm-engine.ts so the initial bundle stays small.
 */

import type { ModelLoadProgress, ProgressCallback, CompletionResult, ChatMessage } from './webllm-engine.js';

// MediaPipe types (the package exports these at runtime)
let LlmInference: any = null;
let FilesetResolver: any = null;
let instance: any = null;
let loadedModelUrl: string | null = null;

/** Resolve the MediaPipe WASM fileset once */
async function ensureFileset(): Promise<any> {
  if (!FilesetResolver) {
    try {
      // @ts-ignore — no types shipped for @mediapipe/tasks-genai
      const mp = await import('@mediapipe/tasks-genai');
      FilesetResolver = mp.FilesetResolver;
      LlmInference = mp.LlmInference;
    } catch {
      // @ts-ignore — CDN URL, no types
      const mp = await import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-genai@0.10.24/genai_bundle.mjs');
      FilesetResolver = mp.FilesetResolver;
      LlmInference = mp.LlmInference;
    }
  }
  return FilesetResolver;
}

export interface LiteRTModelConfig {
  /** URL to the .bin weights file (can be a HuggingFace URL or local path) */
  modelUrl: string;
  /** Maximum tokens the model can generate */
  maxTokens: number;
  /** Number of tokens in context window */
  contextWindow: number;
}

/** Model configs keyed by model tier ID */
export const LITERT_MODELS: Record<string, LiteRTModelConfig> = {
  'gemma-4-e2b-it-int4': {
    modelUrl: 'https://huggingface.co/nicfab/Gemma3-1B-IT/resolve/main/model.bin',
    maxTokens: 1024,
    contextWindow: 8192,
  },
  'gemma-4-e4b-it-int4': {
    modelUrl: 'https://huggingface.co/nicfab/Gemma3-4B-IT/resolve/main/model.bin',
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

  if (instance && loadedModelUrl === config.modelUrl) {
    onProgress({ stage: 'ready', progress: 100, text: 'Model already loaded' });
    return;
  }

  // Unload previous
  if (instance) {
    try { instance.close(); } catch { /* ok */ }
    instance = null;
    loadedModelUrl = null;
  }

  onProgress({ stage: 'downloading', progress: 5, text: 'Loading MediaPipe GenAI runtime...' });

  const fsr = await ensureFileset();
  const fileset = await fsr.forGenAiTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-genai/wasm',
  );

  onProgress({ stage: 'downloading', progress: 15, text: 'Downloading model weights...' });

  instance = await LlmInference.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: config.modelUrl },
    maxTokens: config.maxTokens,
    // Progress callbacks aren't natively supported by MediaPipe yet,
    // but the await itself covers the download time.
  });

  loadedModelUrl = config.modelUrl;

  // Warm-up
  onProgress({ stage: 'warming-up', progress: 90, text: 'Warm-up inference...' });
  try {
    await liteRTGenerate([{ role: 'user', content: 'Hi' }], { maxTokens: 5 });
  } catch { /* warm-up failure non-fatal */ }

  onProgress({ stage: 'ready', progress: 100, text: 'Model ready' });
}

function formatPrompt(messages: ChatMessage[]): string {
  // Gemma instruction format
  let prompt = '';
  for (const msg of messages) {
    if (msg.role === 'system') {
      prompt += `<start_of_turn>user\nSystem: ${msg.content}<end_of_turn>\n`;
    } else if (msg.role === 'user') {
      prompt += `<start_of_turn>user\n${msg.content}<end_of_turn>\n`;
    } else if (msg.role === 'assistant') {
      prompt += `<start_of_turn>model\n${msg.content}<end_of_turn>\n`;
    }
  }
  prompt += '<start_of_turn>model\n';
  return prompt;
}

export async function liteRTGenerate(
  messages: ChatMessage[],
  options?: { maxTokens?: number; temperature?: number },
): Promise<CompletionResult> {
  if (!instance) throw new Error('LiteRT model not loaded');

  const prompt = formatPrompt(messages);
  const response = await instance.generateResponse(prompt);

  const promptTokens = Math.ceil(prompt.length / 4); // rough estimate
  const completionTokens = Math.ceil((response?.length || 0) / 4);

  return {
    content: response || null,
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
  if (!instance) throw new Error('LiteRT model not loaded');

  const prompt = formatPrompt(messages);
  let content = '';

  await new Promise<void>((resolve, reject) => {
    try {
      instance.generateResponse(
        prompt,
        (partialResult: string, done: boolean) => {
          if (partialResult) {
            // MediaPipe sends cumulative text, extract the delta
            const delta = partialResult.slice(content.length);
            if (delta) {
              content = partialResult;
              onToken(delta);
            }
          }
          if (done) resolve();
        },
      );
    } catch (err) {
      reject(err);
    }
  });

  const promptTokens = Math.ceil(prompt.length / 4);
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
  return instance !== null;
}

export function getLiteRTModelId(): string | null {
  if (!instance || !loadedModelUrl) return null;
  for (const [id, config] of Object.entries(LITERT_MODELS)) {
    if (config.modelUrl === loadedModelUrl) return id;
  }
  return null;
}

export async function unloadLiteRT(): Promise<void> {
  if (instance) {
    try { instance.close(); } catch { /* ok */ }
    instance = null;
    loadedModelUrl = null;
  }
}
