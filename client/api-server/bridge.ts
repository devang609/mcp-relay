/**
 * API Server bridge — handles API requests from the in-page tester
 * and from other same-origin tabs via BroadcastChannel.
 *
 * Since browsers cannot serve HTTP to cross-origin callers,
 * we provide two mechanisms:
 *   1. In-page API tester (direct function call)
 *   2. BroadcastChannel for other MCPRelay tabs on the same origin
 */

import {
  generateCompletion,
  generateCompletionStream,
  isModelLoaded,
  getCurrentModelId,
  type CompletionResult,
} from '../model/webllm-engine.js';
import {
  parseRequest,
  formatResponse,
  formatOpenAIStreamChunk,
  formatOpenAIStreamEnd,
  type ApiFormat,
  type ParsedRequest,
} from './formats.js';

let channel: BroadcastChannel | null = null;
let _serving = false;
let _requestCount = 0;
let _onStatusChange: (() => void) | null = null;

export function getApiServerStatus() {
  return {
    serving: _serving,
    modelLoaded: isModelLoaded(),
    modelId: getCurrentModelId(),
    requestCount: _requestCount,
  };
}

export function onApiServerStatusChange(fn: () => void) {
  _onStatusChange = fn;
}

function notify() {
  _onStatusChange?.();
}

// ── Direct request handler (in-page tester) ─────────────────────

export async function handleApiRequest(
  format: ApiFormat,
  body: any,
  onStreamToken?: (chunk: string) => void,
): Promise<{ status: number; body: any; latencyMs: number }> {
  const start = performance.now();

  if (!isModelLoaded()) {
    return {
      status: 503,
      body: { error: { message: 'No model loaded. Load a model first.', type: 'server_error' } },
      latencyMs: 0,
    };
  }

  try {
    const parsed = parseRequest(format, body);
    const model = getCurrentModelId() || 'gemma-local';

    let result: CompletionResult;

    if (parsed.stream && format === 'openai' && onStreamToken) {
      const streamId = `chatcmpl-${crypto.randomUUID().slice(0, 8)}`;
      result = await generateCompletionStream(
        parsed.messages,
        (token) => {
          onStreamToken(formatOpenAIStreamChunk(token, model, streamId));
        },
        { maxTokens: parsed.maxTokens, temperature: parsed.temperature },
      );
      onStreamToken(formatOpenAIStreamEnd(model, streamId, result.usage));
    } else {
      result = await generateCompletion(parsed.messages, {
        maxTokens: parsed.maxTokens,
        temperature: parsed.temperature,
      });
    }

    _requestCount++;
    notify();

    return {
      status: 200,
      body: formatResponse(format, result, model),
      latencyMs: Math.round(performance.now() - start),
    };
  } catch (err) {
    return {
      status: 500,
      body: { error: { message: err instanceof Error ? err.message : String(err), type: 'server_error' } },
      latencyMs: Math.round(performance.now() - start),
    };
  }
}

// ── BroadcastChannel bridge (same-origin tabs) ──────────────────

export function startApiServer() {
  if (_serving) return;

  try {
    channel = new BroadcastChannel('mcprelay-api');
    channel.onmessage = async (ev) => {
      const { id, format, body } = ev.data;
      if (!id || !format || !body) return;

      const result = await handleApiRequest(format, body);
      channel?.postMessage({ id, ...result });
    };
    _serving = true;
    notify();
  } catch {
    // BroadcastChannel unavailable
  }
}

export function stopApiServer() {
  if (channel) {
    channel.close();
    channel = null;
  }
  _serving = false;
  notify();
}
