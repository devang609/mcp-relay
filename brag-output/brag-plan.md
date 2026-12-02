# Brag Plan: MCPRelay

## What is this app?
MCPRelay is a browser-based platform that runs LLMs entirely in your browser via WebGPU — no server, no API key — and connects them to MCP tool servers, a code sandbox, a knowledge base with semantic search, and an API server that translates between OpenAI, Anthropic, and Gemini formats.

## The angle
The impossible stack: everything that normally requires a backend — model inference, tool orchestration, semantic search, API serving — running in a single browser tab. The hook is the audacity of shipping an entire AI platform as a static site. No Docker. No cloud. Just a browser and a GPU.

## Hook (first 2-3 seconds)
A dark screen. One line types out: "No server." Beat. "No API key." Beat. "No backend." Then the MCPRelay logo slams in with the lightning bolt, and the subtitle: "Your browser is the infrastructure."

## Key moments (the middle)
- **The model loading moment**: A progress bar filling as a 2.4GB Gemma model downloads directly into browser Cache API. GPU detected. VRAM shown. The browser becoming a local AI.
- **Tool orchestration**: The MCP tab showing connected tool servers (DeepWiki, Context7, Firecrawl) with the tool count. A chat message where the LLM calls a tool and gets a result — all in-browser.
- **The API server twist**: The format selector switching between OpenAI → Anthropic → Gemini, with the curl example updating live. Your browser-loaded Gemma model responding as if it were gpt-4o-mini.

## Outro / punchline
"MCPRelay" at full scale. Tagline: "The entire AI stack. In one tab." URL: mcprelay.embarko.app

## User flow worth showing
1. **Entry**: Open the app → GPU detected, model catalog shown with VRAM-aware recommendations → click Load on Gemma
2. **Key action**: Model loaded → switch to MCP tab → browse connected tools → chat with the LLM and watch it call a tool → see the result stream back
3. **Result**: Switch to API tab → pick Anthropic format → the browser is now serving your local model as a Claude-compatible API endpoint

## Tone
- Preset: cinematic
- Creative direction: dark, premium developer tool — like a cinematic trailer for infrastructure software
- Interpretation: Big type, dramatic reveals, confident pacing. The humor is subtle — it comes from the absurdity of this much power running in a browser tab. The tone treats it seriously, which makes the claim more impressive.

## Format: landscape — 1920x1080
## Duration: ~20 seconds

## Visual identity (from the project)
- Background: `#09090b` (near-black with subtle blue/purple radial gradients)
- Accent: `#3b82f6` (electric blue)
- Text: `#fafafa` (near-white primary), `#a1a1aa` (zinc secondary)
- Success: `#22c55e`
- Display font: Inter (400-700)
- Body/code font: JetBrains Mono (400-500)
- Strongest visual element: The glassmorphism header with backdrop-filter blur, the dark gradient cards with inner highlight overlays, and the lightning bolt ⚡ logo

## Share copy (draft)
Your browser has a GPU. MCPRelay turns it into a full AI stack — local LLM, MCP tools, semantic search, and an API server that speaks OpenAI, Anthropic, and Gemini. No backend required. mcprelay.embarko.app

## Audio direction
- Role: cinematic support — steady, clean bed that builds confidence without competing with the visuals
- Music: `happy-beats-business-moves-vol-12-by-ende-dot-app.mp3` — steady and clean, 110 BPM, good for cinematic pacing
- Music treatment: fade in from 0s over 0.5s, volume 0.30-0.35, gentle fade-out over last 1.5s
- Music cue guidance: preset available at 110 BPM. Strong cues: ~8.74s for the model load reveal, ~13.11s for the tool orchestration moment, ~17.47s for the API format twist. Beat grid at ~0.55s intervals for sequential card reveals.
- Audio-reactive treatment: subtle; use music RMS/bass to make the lightning bolt logo glow breathe and card borders pulse faintly. No waveform/equalizer visuals.
- SFX posture: moderate, cinematic restraint. 3-4 well-placed cues at key reveals. Motion-matched.
- Audio-coupled moments: typed text in hook with keyboard sounds, card reveals with soft placement sounds, format selector switching with UI click, logo slam with impact bell
- Restraint rule: audio must not feel like a hype reel. Keep it confident and clean, not aggressive.

## Storyboard

### Scene 1 — The Hook — 4s
Dark screen, `#09090b` background. Three lines type out in sequence, JetBrains Mono, medium weight:
- "No server." (appears at 0.3s, holds)
- "No API key." (appears at 1.3s, holds)
- "No backend." (appears at 2.3s, holds 0.5s)
At 3.0s, all three lines fade as the MCPRelay logo (⚡ lightning bolt + "MCPRelay" in Inter 700) slams in center-screen. Below it, a subtitle in `#a1a1aa`: "Your browser is the infrastructure."
Sequential/interaction: yes — three lines type in one by one with cursor blink, then logo slam replaces them
Audio intent: build tension with the typing, release with the logo slam
Audio-coupled idea: subtle keypress sounds for each line typing, then impactBell on the logo slam at ~3.0s
Music: fades in at 0.0s, low and building
Transition mood: dramatic → Scene 2

### Scene 2 — The GPU Awakens — 4s
A recreation of the sidebar model card. Dark card with green "GPU Detected" indicator, GPU name, VRAM readout. Below it, a progress bar filling 0→100% as "Downloading Gemma 4 E2B (2.4 GB)" text shows. The progress bar is `#3b82f6` accent blue. When it completes, a green `#22c55e` "Model Ready" status appears.
Sequential/interaction: yes — progress bar animates from 0 to 100%, then status flips to ready
Audio intent: momentum building, the machine waking up
Audio-coupled idea: soft ticking as progress fills, success chime when model is ready (~8.74s strong cue)
Music: building steadily
Transition mood: clean → Scene 3

### Scene 3 — Tools & Intelligence — 5s
Split view recreation. Left side: the MCP tool browser showing 3 connected servers (DeepWiki, Context7, Firecrawl) with tool counts. Right side: a chat message where the user asks a question, and the assistant responds with a tool call badge ("Called: deep_research") and a streamed response. The tool call badge glows `#3b82f6`. Below the chat, small stats: "12 tools · 3 servers · 0 API calls".
Sequential/interaction: yes — servers appear one by one on the left, then the chat message streams on the right with the tool call badge appearing mid-stream
Audio intent: the product demonstrating capability, satisfying flow
Audio-coupled idea: card-place sounds for each server appearing, soft click for tool call badge (~13.11s strong cue)
Music: at full energy
Transition mood: clean → Scene 4

### Scene 4 — The Format Trick — 4s
The API Server tab recreation. Three format buttons (OpenAI, Anthropic, Gemini) in a row. A cursor clicks "Anthropic" — the endpoint changes to `/v1/messages`, the model alias changes to `claude-3-haiku-20240307`, and the curl example updates live below. A subtle text note: "Your Gemma model. Their format." The format buttons have `#3b82f6` active state.
Sequential/interaction: yes — simulate a cursor click on the Anthropic button, watch the endpoint and alias swap
Audio intent: the clever twist, the "wait, what?" moment
Audio-coupled idea: mouseclick sound on format switch, subtle whoosh as the curl example updates (~17.47s strong cue)
Music: confident, steady
Transition mood: dramatic → Scene 5

### Scene 5 — The Punchline — 3s
Full black screen. "MCPRelay" in Inter 700 at massive scale, centered, `#fafafa`. Below it in `#a1a1aa` Inter 400: "The entire AI stack. In one tab." Below that, a small `#3b82f6` link: "mcprelay.embarko.app". The ⚡ lightning bolt pulses with a subtle blue glow.
Sequential/interaction: none — clean hold on the final card
Audio intent: confident landing, the claim delivered
Audio-coupled idea: soft impactBell on appearance (~22.93s strong cue), then music fades
Music: fades out over last 1.5s
Transition mood: end

**Music mood for this video:** cinematic, clean, confident
**Audio summary:** A steady, professional music bed builds from the typed hook through the product demonstration, with sparse cinematic SFX reinforcing key reveals — keyboard sounds for the typed hook, an impact bell for the logo slam, card placement sounds for sequential UI elements, and a final resonant bell for the outro. The audio layer supports the premium developer-tool feel without ever getting loud or aggressive.
