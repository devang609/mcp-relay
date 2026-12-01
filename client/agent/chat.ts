import { generateCompletion, generateCompletionStream, isModelLoaded, resetChat, type ChatMessage, type CompletionResult } from '../model/webllm-engine.js';
import { cloudCompletion, CLOUD_PROVIDERS } from '../model/cloud-provider.js';
import { getConfig } from '../store/index.js';
import { searchKnowledge, formatContextForLLM } from '../knowledge/search.js';
import { getEmbedderStatus } from '../knowledge/embedder.js';
import { getItemCount } from '../knowledge/store.js';

export interface ChatOptions {
  query: string;
  onToken?: (token: string) => void;
  signal?: AbortSignal;
}

export interface ChatResponse {
  answer: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
}

export async function chat(opts: ChatOptions): Promise<ChatResponse> {
  const { query, onToken, signal } = opts;
  const startTime = performance.now();

  signal?.throwIfAborted();

  if (isModelLoaded()) {
    await resetChat();
  }

  // RAG: search knowledge base for relevant context
  let knowledgeContext = '';
  const { status: embedderStatus } = getEmbedderStatus();
  if (embedderStatus === 'ready' || await getItemCount() > 0) {
    try {
      const results = await searchKnowledge(query);
      knowledgeContext = formatContextForLLM(results);
    } catch { /* non-fatal */ }
  }

  const systemPrompt = knowledgeContext
    ? `You are a helpful coding assistant. When asked to write code, respond with clean, well-formatted code using markdown code blocks (\`\`\`language). Explain briefly what the code does. Do NOT output raw JSON objects or tool calls.\n\n${knowledgeContext}`
    : 'You are a helpful coding assistant. When asked to write code, respond with clean, well-formatted code using markdown code blocks (```language). Explain briefly what the code does. Do NOT output raw JSON objects or tool calls.';

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: query },
  ];

  let result: CompletionResult;

  if (isModelLoaded()) {
    if (onToken) {
      result = await generateCompletionStream(messages, onToken, { temperature: 0.3, maxTokens: 1024, frequencyPenalty: 0.5 });
    } else {
      result = await generateCompletion(messages, { temperature: 0.3, maxTokens: 1024, frequencyPenalty: 0.5 });
    }
  } else {
    const cloudKey = await getConfig('cloudApiKey') as string | undefined;
    const providerId = await getConfig('cloudProvider') as string | undefined;

    if (!cloudKey) {
      throw new Error('No model loaded and no cloud API key configured');
    }

    const provider = CLOUD_PROVIDERS.find(p => p.id === providerId) || CLOUD_PROVIDERS[0];
    result = await cloudCompletion(cloudKey, provider, messages, {
      temperature: 0.2,
      maxTokens: 2048,
      signal,
      onToken,
    });
  }

  return {
    answer: result.content || 'No response from model.',
    tokensIn: result.usage.prompt_tokens,
    tokensOut: result.usage.completion_tokens,
    latencyMs: Math.round(performance.now() - startTime),
  };
}
