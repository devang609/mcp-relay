/**
 * Engine facade — all consumers import from here.
 * Delegates to LiteRT-LM (MediaPipe WebGPU) for local inference.
 */

import {
  loadLiteRTModel,
  liteRTGenerate,
  liteRTGenerateStream,
  isLiteRTLoaded,
  getLiteRTModelId,
  unloadLiteRT,
} from './litert-engine.js';

export interface ModelLoadProgress {
  stage: 'checking-storage' | 'downloading' | 'compiling' | 'warming-up' | 'ready' | 'error';
  progress: number; // 0-100
  text: string;
  bytesLoaded?: number;
  bytesTotal?: number;
}

export type ProgressCallback = (progress: ModelLoadProgress) => void;

export async function loadModel(modelId: string, onProgress: ProgressCallback): Promise<void> {
  // Request persistent storage before a potentially large download
  onProgress({ stage: 'checking-storage', progress: 0, text: 'Checking storage...' });
  try {
    if (navigator.storage?.persist) {
      const persisted = await navigator.storage.persist();
      if (!persisted) {
        console.warn('Storage persistence not granted — weights may be evicted');
      }
    }
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const freeMB = Math.round(((est.quota || 0) - (est.usage || 0)) / (1024 * 1024));
      onProgress({
        stage: 'checking-storage',
        progress: 2,
        text: `${freeMB}MB storage available`,
      });
    }
  } catch {
    // Storage API unavailable
  }

  await loadLiteRTModel(modelId, onProgress);
}

export interface ToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: string;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface CompletionResult {
  content: string | null;
  toolCalls: ToolCall[];
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

export async function generateCompletion(
  messages: ChatMessage[],
  options?: {
    maxTokens?: number;
    temperature?: number;
    tools?: ToolDef[];
    frequencyPenalty?: number;
  },
): Promise<CompletionResult> {
  if (!isLiteRTLoaded()) {
    throw new Error('Model not loaded');
  }
  return liteRTGenerate(messages, {
    maxTokens: options?.maxTokens,
    temperature: options?.temperature,
  });
}

export async function generateCompletionStream(
  messages: ChatMessage[],
  onToken: (token: string) => void,
  options?: {
    maxTokens?: number;
    temperature?: number;
    frequencyPenalty?: number;
  },
): Promise<CompletionResult> {
  if (!isLiteRTLoaded()) {
    throw new Error('Model not loaded');
  }
  return liteRTGenerateStream(messages, onToken, {
    maxTokens: options?.maxTokens,
    temperature: options?.temperature,
  });
}

export async function resetChat(): Promise<void> {
  // LiteRT-LM is stateless per call — no chat history to reset
}

export function isModelLoaded(): boolean {
  return isLiteRTLoaded();
}

export function getCurrentModelId(): string | null {
  return getLiteRTModelId();
}

export async function unloadModel(): Promise<void> {
  await unloadLiteRT();
}
