import { state, formatNumber } from '../state.js';

export function renderDashboard(): string {
  return `
    <div style="padding:24px; overflow-y:auto; flex:1;">
      <h2 style="font-size:20px; margin-bottom:16px;">Dashboard</h2>
      <div class="card">
        <div class="card-header"><span class="card-title">Session Summary</span></div>
        ${state.totalTokens === 0 && state.totalQueries === 0 ? `
          <div style="text-align:center; padding:24px; color:var(--text-muted); font-size:13px;">No activity yet — start a chat to see stats here</div>
        ` : `
          <div class="stat-grid">
            <div class="stat">
              <div class="stat-value accent">${formatNumber(state.totalTokens)}</div>
              <div class="stat-label">Total Tokens</div>
            </div>
            <div class="stat">
              <div class="stat-value">${state.totalQueries}</div>
              <div class="stat-label">Queries</div>
            </div>
            <div class="stat">
              <div class="stat-value success">${state.totalToolCalls}</div>
              <div class="stat-label">Browser Tool Calls</div>
            </div>
            <div class="stat">
              <div class="stat-value relay">${state.relayToolCalls}</div>
              <div class="stat-label">Relay Tool Calls</div>
            </div>
          </div>
        `}
      </div>
      <div class="card" style="margin-top:16px;">
        <div class="card-header"><span class="card-title">Architecture</span></div>
        <div style="font-size:13px; color:var(--text-secondary); line-height:1.6;">
          <p><strong>LLM Tab</strong> — Run an LLM directly in your browser via WebGPU (Gemma 4 via LiteRT-LM) or use a cloud API key (Groq, OpenAI, OpenRouter). Proves LLMs can run client-side.</p>
          <p style="margin-top:8px;"><strong>MCP Tab</strong> — Browse, search, and test MCP server tools. Connect any MCP server and manually invoke tools with custom parameters.</p>
          <p style="margin-top:8px;"><strong>Sandbox Tab</strong> — Write JavaScript programs that call MCP tools through a typed facade, executed in a QuickJS WASM sandbox. Code Mode: one program instead of N tool calls.</p>
          <p style="margin-top:8px;"><strong>Relay Bridge</strong> — External agents (Claude Desktop, Cursor, Codex) connect via the relay URL. This tab executes their tool calls in-browser.</p>
        </div>
      </div>
    </div>
  `;
}

export function attachDashboardEvents() {
  // No special events for dashboard
}
