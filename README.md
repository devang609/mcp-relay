# MCPRelay — Code Mode Agent Harness

<video src="brag-output/brag.mp4" poster="brag-output/brag.jpg" width="100%" autoplay loop muted playsinline></video>

**Your agent writes programs instead of making tool calls.**

MCPRelay cuts LLM tool-calling cost by giving the model three tools instead of fifty: `search_tools`, `describe_tools`, and `execute`. The model searches for what it needs, pulls a few schemas, writes a short JavaScript program against a typed facade, and that program runs in a QuickJS-WASM sandbox in your browser tab.

Only the program's return value re-enters the model's context, so large intermediate tool results never cost tokens.

## How it works

1. **Search** — the model queries the tool catalog by keyword
2. **Describe** — it pulls TypeScript signatures for just the tools it needs
3. **Execute** — it writes a JavaScript program that calls those tools, and the sandbox runs it

Instead of sending 50 tool schemas (thousands of tokens) every turn, the model sees 3 tools and a compact facade. The sandbox runs in your browser — nothing executes on the server.

## Quick start

```bash
npm install
npm run dev
```

Open http://localhost:5173. Either:
- **Load a local model** (requires WebGPU / Chromium) — downloads ~400MB–1GB to your browser
- **Paste a cloud API key** (Groq, OpenAI, or OpenRouter) — works immediately

The free tool pack (DeepWiki, Context7) is pre-wired. Add your own MCP servers on the Servers tab.

### Relay access

Each browser tab generates its own key. Point an agent at `/relay/mcp` and send the key as `Authorization: Bearer <key>`; both are in the Relay Bridge card. A key reaches only that tab's servers and stops working about 2 minutes after the tab closes. Sessions are held in memory, so run a single server process.

A local run listens on `127.0.0.1`. When `PORT` is set, as hosting platforms do, it listens on `0.0.0.0`; `HOST` overrides either. Anyone who can reach a hosted server can open their own session and use it to call public MCP servers. MCP servers on private or local addresses are blocked.

Memory held per visitor is capped so the server fits in 256 MB: 1 MB of tool lists per tab (32 MB in total), 20 unanswered calls per tab (8 MB of arguments in total), 5 MB per tool response and 8 outgoing requests at a time. `npm start` also caps the Node heap at 128 MB, so memory is reclaimed before the limit is reached.

## Architecture

```
Browser                          Server (Node/Fastify)
┌──────────────────────┐         ┌───────────────────┐
│ WebLLM / Cloud API   │         │ SQLite catalog     │
│ ↓                    │         │ MCP proxy          │
│ Code Mode loop       │  HTTP   │ Relay endpoint     │
│ ↓                    │◄───────►│ Counter aggregation│
│ QuickJS sandbox      │         └───────────────────┘
│ (WASM, 64MB cap)     │
│ ↓                    │
│ Dashboard / Counters │
└──────────────────────┘
```

**Server** — Fastify + SQLite. Caches tool catalogs, proxies tool calls (streaming, with semaphore), serves the relay for Stage 2. Never stores prompts, tokens, arguments, or results.

**Browser** — QuickJS-WASM sandbox with injected host functions. Fresh context per execution. Memory-capped at 64MB with interrupt handler for runaway loops. Tool credentials live in host function closures — generated code can never read a token.

## Stages

| Stage | What it does | Trust level |
|-------|-------------|-------------|
| 0 | Load a model, use free tools, see counters | No account, no key needed |
| 1 | Connect your own MCP servers | Paste a URL and optional API key |
| 2 | Relay endpoint for desktop agents | Tab stays open, agent calls through |

## Stack

- **Server**: Node 20, Fastify, SQLite (better-sqlite3)
- **Sandbox**: quickjs-emscripten (async variant)
- **Local inference**: WebLLM (@mlc-ai/web-llm), Qwen2.5-Coder models
- **Client state**: IndexedDB + Cache Storage
- **Build**: Vite, TypeScript

## Privacy

- Keys stored in IndexedDB on your device, never sent to our server
- MCP tokens transit the proxy (forwarded, never stored, never logged)
- No accounts, no server-side user data
- Dashboard numbers are aggregate and anonymous

## Special Thanks

This project stands on the shoulders of incredible open-source work:

- **[LiteRT-LM](https://github.com/nicfv/litert-lm)** — WebGPU-accelerated local LLM inference that powers on-device chat
- **[WebLLM](https://github.com/mlc-ai/web-llm)** — the original local inference engine that got this project running in the browser
- **[Transformers.js](https://github.com/huggingface/transformers.js)** — client-side embeddings for the knowledge base semantic search
- **[WebGPU](https://www.w3.org/TR/webgpu/)** — the browser API that makes GPU-accelerated inference possible without a server
- **[QuickJS](https://bellard.org/quickjs/) / [quickjs-emscripten](https://github.com/nicolo-ribaudo/quickjs-emscripten)** — the WASM sandbox where agent-generated code runs safely
- **[Fastify](https://fastify.dev/)** — fast, low-overhead server framework
- **[Vite](https://vite.dev/)** — build tooling and dev server
- **[Qwen2.5-Coder](https://github.com/QwenLM/Qwen2.5-Coder)** — the default local model family for code generation
- **[Forma](https://github.com/wrong-nebula/forma)** — headless 3D modeling engine via WASM (upcoming integration)

## License

MIT


```shell
$env:PATH = "C:\node-v24.21.0-win-x64;$env:PATH"; cd D:\embarko; npm run dev
```