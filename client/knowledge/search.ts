/**
 * Chunking + semantic search over the knowledge store.
 */

import { embed } from './embedder.js';
import { getAllChunks, type KnowledgeChunk } from './store.js';

const MAX_CHUNK_CHARS = 500;
const OVERLAP_CHARS = 50;

export function chunkText(text: string): string[] {
  const paragraphs = text.split(/\n\s*\n/).filter(p => p.trim());
  const chunks: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (trimmed.length <= MAX_CHUNK_CHARS) {
      chunks.push(trimmed);
    } else {
      // Split long paragraphs by sentences
      const sentences = trimmed.match(/[^.!?]+[.!?]+\s*/g) || [trimmed];
      let current = '';
      for (const sent of sentences) {
        if (current.length + sent.length > MAX_CHUNK_CHARS && current) {
          chunks.push(current.trim());
          // Overlap: keep last bit of previous chunk
          const overlap = current.slice(-OVERLAP_CHARS);
          current = overlap + sent;
        } else {
          current += sent;
        }
      }
      if (current.trim()) chunks.push(current.trim());
    }
  }

  return chunks.filter(c => c.length > 20);
}

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot; // already normalized by the embedder
}

export interface SearchResult {
  chunk: KnowledgeChunk;
  score: number;
}

export async function searchKnowledge(query: string, topK = 4, threshold = 0.3): Promise<SearchResult[]> {
  const allChunks = await getAllChunks();
  if (allChunks.length === 0) return [];

  const queryVec = await embed(query);
  const scored = allChunks.map(chunk => ({
    chunk,
    score: cosineSimilarity(queryVec, chunk.embedding),
  }));

  return scored
    .filter(r => r.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

export function formatContextForLLM(results: SearchResult[]): string {
  if (results.length === 0) return '';
  const contextParts = results.map((r, i) =>
    `[Source ${i + 1}] (relevance: ${(r.score * 100).toFixed(0)}%)\n${r.chunk.text}`
  );
  return `The user has a personal knowledge base. Here are relevant excerpts:\n\n${contextParts.join('\n\n')}\n\nUse this context to inform your answer when relevant. If the context doesn't help, ignore it.`;
}
