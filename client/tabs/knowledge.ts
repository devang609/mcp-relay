import { state, escapeHtml, renderApp } from '../state.js';
import { saveItem, getAllItems, deleteItem, getItemCount, type KnowledgeItem } from '../knowledge/store.js';
import { ensureEmbedder, embed, embedBatch, getEmbedderStatus, onEmbedderStatusChange } from '../knowledge/embedder.js';
import { chunkText, searchKnowledge, type SearchResult } from '../knowledge/search.js';

let items: Array<{ id: string; title: string; source: string; addedAt: number; chunkCount: number }> = [];
let loaded = false;
let ingesting = false;
let ingestProgress = '';
let searchQuery = '';
let searchResults: SearchResult[] = [];
let searching = false;

async function loadItems() {
  items = await getAllItems();
  loaded = true;
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function sourceIcon(src: string): string {
  if (src === 'webpage') return '&#x1F310;';
  if (src === 'file') return '&#x1F4C4;';
  return '&#x1F4DD;';
}

export function renderKnowledge(): string {
  const { status, progress } = getEmbedderStatus();
  const statusDot = status === 'ready' ? 'ready' : status === 'loading' ? 'loading' : status === 'error' ? 'error' : 'idle';

  return `
    <div style="display:flex; flex-direction:column; gap:16px; padding:24px; overflow-y:auto; flex:1; min-height:0; max-width:800px; margin:0 auto; width:100%;">
      <div class="card">
        <div class="card-header">
          <span class="card-title">Your Knowledge Base</span>
          <div class="status-dot ${statusDot}"></div>
        </div>
        <div style="font-size:13px; color:var(--text-secondary); margin-bottom:12px;">
          Add notes, documents, or web content. The AI will use it to give you better, more personal answers.
        </div>

        ${status === 'loading' ? `
          <div style="padding:8px 10px; background:var(--bg-tertiary); border-radius:var(--radius); font-size:12px; margin-bottom:12px; color:var(--text-muted);">
            ${escapeHtml(progress)}
          </div>
        ` : ''}

        ${ingesting ? `
          <div style="padding:8px 10px; background:var(--bg-tertiary); border-radius:var(--radius); font-size:12px; margin-bottom:12px; color:var(--accent);">
            ${escapeHtml(ingestProgress)}
          </div>
        ` : ''}

        <!-- Add text -->
        <div style="display:flex; flex-direction:column; gap:8px; margin-bottom:16px;">
          <input class="input-field" id="knowledge-title" placeholder="Title (e.g. &quot;Meeting notes&quot;, &quot;Project spec&quot;)" style="font-size:13px;" />
          <textarea class="input-field" id="knowledge-text" placeholder="Paste any text here — notes, documentation, articles, code, anything you want the AI to know about..." rows="5" style="font-size:13px; resize:vertical; font-family:inherit;"></textarea>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-primary" id="btn-add-text" ${ingesting ? 'disabled' : ''}>Add to Knowledge</button>
            <label class="btn" style="cursor:pointer; display:inline-flex; align-items:center; gap:4px;" ${ingesting ? '' : ''}>
              <input type="file" id="knowledge-file" accept=".txt,.md,.csv,.json,.log,.html,.xml,.js,.ts,.py,.java,.go,.rs,.c,.cpp,.h,.css,.yaml,.yml,.toml,.ini,.cfg,.env,.sh,.bat,.ps1,.sql,.r,.rb,.php,.swift,.kt" style="display:none;" multiple />
              Upload Files
            </label>
          </div>
        </div>
      </div>

      <!-- Items list -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">Indexed Items (${items.length})</span>
          ${items.length > 0 ? `<span style="font-size:11px; color:var(--text-muted);">${items.reduce((s, i) => s + i.chunkCount, 0)} chunks total</span>` : ''}
        </div>
        ${items.length === 0 ? `
          <div style="text-align:center; padding:24px; color:var(--text-muted); font-size:13px;">
            No knowledge added yet. Paste some text above to get started.
          </div>
        ` : ''}
        <div style="display:flex; flex-direction:column; gap:6px;">
          ${items.sort((a, b) => b.addedAt - a.addedAt).map(item => `
            <div style="display:flex; align-items:center; justify-content:space-between; padding:10px 12px; background:var(--bg-tertiary); border-radius:var(--radius); border:1px solid var(--border);">
              <div style="flex:1; min-width:0;">
                <div style="font-size:13px; font-weight:500; color:var(--text-primary); display:flex; align-items:center; gap:6px;">
                  <span>${sourceIcon(item.source)}</span>
                  ${escapeHtml(item.title)}
                </div>
                <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">
                  ${timeAgo(item.addedAt)} · ${item.chunkCount} chunk${item.chunkCount !== 1 ? 's' : ''}
                </div>
              </div>
              <button class="btn btn-sm" data-delete-item="${item.id}" style="color:var(--error); flex-shrink:0;">Remove</button>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Search your knowledge -->
      ${items.length > 0 ? `
        <div class="card">
          <div class="card-header">
            <span class="card-title">Search Your Knowledge</span>
          </div>
          <div style="display:flex; gap:8px; margin-bottom:12px;">
            <input class="input-field" id="knowledge-search" placeholder="Ask a question or search for something..." value="${escapeHtml(searchQuery)}" style="font-size:13px; flex:1;" />
            <button class="btn btn-primary" id="btn-search-knowledge" ${searching ? 'disabled' : ''}>${searching ? 'Searching...' : 'Search'}</button>
          </div>
          ${searchResults.length > 0 ? `
            <div style="font-size:12px; color:var(--text-muted); margin-bottom:8px;">
              Found ${searchResults.length} relevant chunk${searchResults.length !== 1 ? 's' : ''}
            </div>
            <div style="display:flex; flex-direction:column; gap:8px;">
              ${searchResults.map((r, i) => `
                <div style="padding:10px 12px; background:var(--bg-tertiary); border-radius:var(--radius); border-left:3px solid ${r.score > 0.6 ? 'var(--success)' : r.score > 0.4 ? 'var(--accent)' : 'var(--text-muted)'};">
                  <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                    <span style="font-size:11px; font-weight:600; color:var(--text-secondary);">Match ${i + 1}</span>
                    <span style="font-size:11px; padding:2px 6px; border-radius:10px; background:${r.score > 0.6 ? 'rgba(74,222,128,0.15)' : r.score > 0.4 ? 'rgba(96,165,250,0.15)' : 'rgba(148,163,184,0.15)'}; color:${r.score > 0.6 ? 'var(--success)' : r.score > 0.4 ? 'var(--accent)' : 'var(--text-muted)'};">${(r.score * 100).toFixed(0)}% match</span>
                  </div>
                  <div style="font-size:12px; color:var(--text-primary); line-height:1.5; white-space:pre-wrap; word-break:break-word;">${escapeHtml(r.chunk.text)}</div>
                </div>
              `).join('')}
            </div>
          ` : searchQuery && !searching ? `
            <div style="text-align:center; padding:12px; color:var(--text-muted); font-size:12px;">
              No matching knowledge found. Try different words or add more content.
            </div>
          ` : ''}
        </div>
      ` : ''}

      <!-- How it works -->
      <div class="card" style="opacity:0.7;">
        <div style="font-size:12px; color:var(--text-muted); line-height:1.6;">
          <strong style="color:var(--text-secondary);">How it works:</strong>
          Your text is split into small pieces and converted into numbers (embeddings) by a tiny AI model (~23MB) that runs in your browser.
          When you chat, the AI finds the most relevant pieces and reads them before answering.
          Everything stays on your device — nothing is uploaded.
        </div>
      </div>
    </div>
  `;
}

async function ingestText(title: string, text: string, source: 'text' | 'file' | 'webpage') {
  ingesting = true;
  ingestProgress = 'Preparing embedding model...';
  renderApp();

  try {
    await ensureEmbedder();

    const chunks = chunkText(text);
    if (chunks.length === 0) {
      ingesting = false;
      renderApp();
      return;
    }

    ingestProgress = `Embedding ${chunks.length} chunks...`;
    renderApp();

    const embeddings = await embedBatch(chunks, (done, total) => {
      ingestProgress = `Embedding chunk ${done} / ${total}...`;
      renderApp();
    });

    const itemId = crypto.randomUUID();
    const knowledgeItem: KnowledgeItem = {
      id: itemId,
      title,
      source,
      addedAt: Date.now(),
      chunks: chunks.map((text, i) => ({
        id: `${itemId}-${i}`,
        itemId,
        text,
        embedding: embeddings[i],
      })),
    };

    await saveItem(knowledgeItem);
    await loadItems();

    ingestProgress = `Added "${title}" — ${chunks.length} chunks indexed`;
    renderApp();
    setTimeout(() => { ingesting = false; renderApp(); }, 2000);
  } catch (err) {
    ingestProgress = `Error: ${err instanceof Error ? err.message : String(err)}`;
    renderApp();
    setTimeout(() => { ingesting = false; renderApp(); }, 4000);
  }
}

export function attachKnowledgeEvents() {
  if (!loaded) {
    loadItems().then(() => renderApp());
  }

  onEmbedderStatusChange(() => renderApp());

  document.getElementById('btn-add-text')?.addEventListener('click', () => {
    const titleInput = document.getElementById('knowledge-title') as HTMLInputElement;
    const textInput = document.getElementById('knowledge-text') as HTMLTextAreaElement;
    const text = textInput?.value?.trim();
    if (!text) return;
    const title = titleInput?.value?.trim() || `Note (${new Date().toLocaleDateString()})`;
    ingestText(title, text, 'text');
    if (titleInput) titleInput.value = '';
    if (textInput) textInput.value = '';
  });

  document.getElementById('knowledge-file')?.addEventListener('change', async (e) => {
    const files = (e.target as HTMLInputElement).files;
    if (!files || files.length === 0) return;

    for (const file of Array.from(files)) {
      try {
        const text = await file.text();
        if (text.trim().length < 20) continue;
        await ingestText(file.name, text, 'file');
      } catch {
        ingestProgress = `Failed to read ${file.name}`;
        renderApp();
      }
    }
  });

  // Search knowledge
  const searchInput = document.getElementById('knowledge-search') as HTMLInputElement;
  const handleSearch = async () => {
    const q = searchInput?.value?.trim();
    if (!q) return;
    searchQuery = q;
    searching = true;
    searchResults = [];
    renderApp();
    try {
      await ensureEmbedder();
      searchResults = await searchKnowledge(q, 6, 0.25);
    } catch (err) {
      console.error('Search failed:', err);
    }
    searching = false;
    renderApp();
  };

  document.getElementById('btn-search-knowledge')?.addEventListener('click', handleSearch);
  searchInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSearch();
  });

  document.querySelectorAll('[data-delete-item]').forEach(el => {
    el.addEventListener('click', async () => {
      const itemId = (el as HTMLElement).dataset.deleteItem!;
      await deleteItem(itemId);
      await loadItems();
      renderApp();
    });
  });
}
