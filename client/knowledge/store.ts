/**
 * Knowledge store — IndexedDB for knowledge items + embeddings.
 * Separate DB so we don't bump the main app's schema version.
 */

const DB_NAME = 'mcprelay-knowledge';
const DB_VERSION = 1;

export interface KnowledgeItem {
  id: string;
  title: string;
  source: 'text' | 'file' | 'webpage';
  addedAt: number;
  chunks: KnowledgeChunk[];
}

export interface KnowledgeChunk {
  id: string;
  itemId: string;
  text: string;
  embedding: Float32Array;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) {
        db.createObjectStore('items', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('chunks')) {
        const store = db.createObjectStore('chunks', { keyPath: 'id' });
        store.createIndex('itemId', 'itemId');
      }
    };
  });
}

export async function saveItem(item: KnowledgeItem): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['items', 'chunks'], 'readwrite');
  const itemStore = tx.objectStore('items');
  const chunkStore = tx.objectStore('chunks');

  const { chunks, ...meta } = item;
  itemStore.put({ ...meta, chunkCount: chunks.length });
  for (const chunk of chunks) {
    chunkStore.put({ ...chunk, embedding: Array.from(chunk.embedding) });
  }

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllItems(): Promise<Array<Omit<KnowledgeItem, 'chunks'> & { chunkCount: number }>> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction('items', 'readonly').objectStore('items').getAll();
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result || []);
    });
  } catch { return []; }
}

export async function getAllChunks(): Promise<KnowledgeChunk[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction('chunks', 'readonly').objectStore('chunks').getAll();
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const rows = req.result || [];
        resolve(rows.map((r: any) => ({
          ...r,
          embedding: new Float32Array(r.embedding),
        })));
      };
    });
  } catch { return []; }
}

export async function deleteItem(itemId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['items', 'chunks'], 'readwrite');
  tx.objectStore('items').delete(itemId);

  const chunkStore = tx.objectStore('chunks');
  const idx = chunkStore.index('itemId');
  const req = idx.openCursor(IDBKeyRange.only(itemId));
  req.onsuccess = () => {
    const cursor = req.result;
    if (cursor) {
      cursor.delete();
      cursor.continue();
    }
  };

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getItemCount(): Promise<number> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction('items', 'readonly').objectStore('items').count();
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
  } catch { return 0; }
}
