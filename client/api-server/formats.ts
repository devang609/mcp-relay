/**
 * API format translators — convert between OpenAI, Anthropic, Gemini
 * request/response shapes and our internal ChatMessage format.
 */

import type { ChatMessage, CompletionResult } from '../model/webllm-engine.js';

export type ApiFormat = 'openai' | 'anthropic' | 'gemini';

// ── Request parsing ─────────────────────────────────────────────

export interface ParsedRequest {
  messages: ChatMessage[];
  stream: boolean;
  maxTokens: number;
  temperature: number;
}

export function parseOpenAIRequest(body: any): ParsedRequest {
  const messages: ChatMessage[] = (body.messages || []).map((m: any) => ({
    role: m.role,
    content: typeof m.content === 'string' ? m.content : m.content?.map((c: any) => c.text).join('') || '',
  }));
  return {
    messages,
    stream: !!body.stream,
    maxTokens: body.max_tokens || body.max_completion_tokens || 1024,
    temperature: body.temperature ?? 0.3,
  };
}

export function parseAnthropicRequest(body: any): ParsedRequest {
  const messages: ChatMessage[] = [];
  if (body.system) {
    const sys = typeof body.system === 'string' ? body.system : body.system.map((b: any) => b.text).join('\n');
    messages.push({ role: 'system', content: sys });
  }
  for (const m of body.messages || []) {
    const content = typeof m.content === 'string' ? m.content : m.content?.map((c: any) => c.text).join('') || '';
    messages.push({ role: m.role, content });
  }
  return {
    messages,
    stream: !!body.stream,
    maxTokens: body.max_tokens || 1024,
    temperature: body.temperature ?? 0.3,
  };
}

export function parseGeminiRequest(body: any): ParsedRequest {
  const messages: ChatMessage[] = [];
  if (body.systemInstruction?.parts) {
    messages.push({ role: 'system', content: body.systemInstruction.parts.map((p: any) => p.text).join('') });
  }
  for (const c of body.contents || []) {
    const role = c.role === 'model' ? 'assistant' : 'user';
    const text = (c.parts || []).map((p: any) => p.text || '').join('');
    messages.push({ role, content: text });
  }
  return {
    messages,
    stream: false, // Gemini streaming is different, keep simple
    maxTokens: body.generationConfig?.maxOutputTokens || 1024,
    temperature: body.generationConfig?.temperature ?? 0.3,
  };
}

export function parseRequest(format: ApiFormat, body: any): ParsedRequest {
  switch (format) {
    case 'openai': return parseOpenAIRequest(body);
    case 'anthropic': return parseAnthropicRequest(body);
    case 'gemini': return parseGeminiRequest(body);
  }
}

// ── Response formatting ─────────────────────────────────────────

export function formatOpenAIResponse(result: CompletionResult, model: string): any {
  return {
    id: `chatcmpl-${crypto.randomUUID().slice(0, 8)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: result.content || '' },
      finish_reason: 'stop',
    }],
    usage: {
      prompt_tokens: result.usage.prompt_tokens,
      completion_tokens: result.usage.completion_tokens,
      total_tokens: result.usage.total_tokens,
    },
  };
}

export function formatOpenAIStreamChunk(token: string, model: string, id: string): string {
  const chunk = {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: { content: token }, finish_reason: null }],
  };
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

export function formatOpenAIStreamEnd(model: string, id: string, usage: CompletionResult['usage']): string {
  const chunk = {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage,
  };
  return `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`;
}

export function formatAnthropicResponse(result: CompletionResult, model: string): any {
  return {
    id: `msg_${crypto.randomUUID().slice(0, 12)}`,
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text: result.content || '' }],
    model,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: result.usage.prompt_tokens,
      output_tokens: result.usage.completion_tokens,
    },
  };
}

export function formatGeminiResponse(result: CompletionResult, model: string): any {
  return {
    candidates: [{
      content: { parts: [{ text: result.content || '' }], role: 'model' },
      finishReason: 'STOP',
      index: 0,
    }],
    usageMetadata: {
      promptTokenCount: result.usage.prompt_tokens,
      candidatesTokenCount: result.usage.completion_tokens,
      totalTokenCount: result.usage.total_tokens,
    },
    modelVersion: model,
  };
}

export function formatResponse(format: ApiFormat, result: CompletionResult, model: string): any {
  switch (format) {
    case 'openai': return formatOpenAIResponse(result, model);
    case 'anthropic': return formatAnthropicResponse(result, model);
    case 'gemini': return formatGeminiResponse(result, model);
  }
}

// ── Example request generators (for the UI) ─────────────────────

export function exampleCurl(format: ApiFormat, baseUrl: string): string {
  switch (format) {
    case 'openai':
      return `curl ${baseUrl}/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer mcprelay" \\
  -d '{
    "model": "gemma-4-e2b",
    "messages": [{"role": "user", "content": "Hello!"}],
    "temperature": 0.3
  }'`;
    case 'anthropic':
      return `curl ${baseUrl}/v1/messages \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: mcprelay" \\
  -H "anthropic-version: 2023-06-01" \\
  -d '{
    "model": "gemma-4-e2b",
    "max_tokens": 1024,
    "messages": [{"role": "user", "content": "Hello!"}]
  }'`;
    case 'gemini':
      return `curl "${baseUrl}/v1beta/models/gemma-4-e2b:generateContent?key=mcprelay" \\
  -H "Content-Type: application/json" \\
  -d '{
    "contents": [{"parts": [{"text": "Hello!"}]}]
  }'`;
  }
}
