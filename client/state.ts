import type { ServerConfig } from '../shared/types.js';
import type { ModelLoadProgress } from './model/webllm-engine.js';

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  result: string;
  latencyMs: number;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  toolCalls?: ToolCallRecord[];
  tokensIn?: number;
  tokensOut?: number;
  rounds?: number;
  latencyMs?: number;
  model?: string;
}

export interface AppState {
  view: 'llm' | 'mcp' | 'sandbox' | 'dashboard' | 'knowledge' | 'api' | 'forma' | 'upscaler';
  gpuCaps: import('./model/webgpu-detect.js').GPUCapabilities | null;
  modelStatus: 'idle' | 'loading' | 'ready' | 'error';
  modelProgress: ModelLoadProgress | null;
  selectedModel: string;
  servers: ServerConfig[];
  messages: ChatMessage[];
  isProcessing: boolean;
  cloudMode: boolean;
  cloudProvider: string;
  hasCloudKey: boolean;
  totalQueries: number;
  totalToolCalls: number;
  totalTokens: number;
  abortController: AbortController | null;
  relayToolCalls: number;
  // MCP tab state
  mcpSelectedTool: string | null;
  mcpToolSearch: string;
  mcpTestResult: string | null;
  mcpTestLoading: boolean;
  // Sandbox tab state
  sandboxCode: string;
  sandboxOutput: string[];
  sandboxResult: unknown | null;
  sandboxRunning: boolean;
  sandboxPrompt: string;
  sandboxGenerating: boolean;
  sandboxFiles: Array<{ name: string; content: string; type: string }>;
  // Forma tab state
  formaCode: string;
  formaOutput: string;
  formaPreviewUrl: string;
  formaRunning: boolean;
  formaExportReady: boolean;
  formaView: string;
  formaPrompt: string;
  formaGenerating: boolean;
  forma3dReady: boolean;
  // Upscaler tab state
  upscalerStatus: 'idle' | 'loading' | 'processing' | 'done' | 'error';
  upscalerProgress: number;
  upscalerFramesDone: number;
  upscalerFramesTotal: number;
  upscalerError: string;
  upscalerNetwork: string;
  upscalerInputName: string;
  upscalerOutputUrl: string;
  gpuLocked: boolean;
}

export const DEFAULT_SERVERS: ServerConfig[] = [
  { url: 'https://mcp.deepwiki.com/mcp', name: 'DeepWiki', enabled: true },
  { url: 'https://mcp.context7.com/mcp', name: 'Context7', enabled: true },
  { url: 'https://mcp.firecrawl.dev/mcp', name: 'Firecrawl', enabled: true },
];

export const state: AppState = {
  view: 'mcp',
  gpuCaps: null,
  modelStatus: 'idle',
  modelProgress: null,
  selectedModel: '',
  servers: [],
  messages: [],
  isProcessing: false,
  cloudMode: false,
  cloudProvider: 'groq',
  hasCloudKey: false,
  totalQueries: 0,
  totalToolCalls: 0,
  totalTokens: 0,
  abortController: null,
  relayToolCalls: 0,
  mcpSelectedTool: null,
  mcpToolSearch: '',
  mcpTestResult: null,
  mcpTestLoading: false,
  sandboxCode: `// Write JS that calls MCP tools via the facade
const results = tools.search("search");
console.log("Found", results.length, "tools");

if (results.length > 0) {
  const tool = results[0];
  console.log("Calling", tool.name);
  const output = tools.call(tool.name, {});
  result(output);
}`,
  sandboxOutput: [],
  sandboxResult: null,
  sandboxRunning: false,
  sandboxPrompt: '',
  sandboxGenerating: false,
  sandboxFiles: [],
  formaCode: `box(2, 1, 0.5)`,
  formaOutput: '',
  formaPreviewUrl: '',
  formaRunning: false,
  formaExportReady: false,
  formaView: 'quad',
  formaPrompt: '',
  formaGenerating: false,
  forma3dReady: false,
  upscalerStatus: 'idle',
  upscalerProgress: 0,
  upscalerFramesDone: 0,
  upscalerFramesTotal: 0,
  upscalerError: '',
  upscalerNetwork: 'websr/cnn-xs',
  upscalerInputName: '',
  upscalerOutputUrl: '',
  gpuLocked: false,
};

export let renderApp: () => void = () => {};
export function setRenderer(fn: () => void) {
  renderApp = () => {
    // Skip full re-renders while streaming code into the editor
    if (state.sandboxGenerating || state.formaGenerating) return;
    fn();
  };
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};

/** Safe for both element content and quoted attribute values. */
export function escapeHtml(str: string): string {
  return String(str ?? '').replace(/[&<>"']/g, c => HTML_ESCAPES[c]);
}

export function formatNumber(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k';
  return String(n);
}

export function formatVRAM(mb: number): string {
  if (mb >= 1024) return (mb / 1024).toFixed(1) + 'GB';
  return mb + 'MB';
}
