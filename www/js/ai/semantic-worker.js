/**
 * Dedicated Module Web Worker for on-device Xenova/all-MiniLM-L6-v2 embeddings.
 * Downloads the quantized ONNX model once (~23 MB) and caches it in browser Cache Storage.
 */

let extractor = null;
let loadingPromise = null;

async function ensureModel() {
  if (extractor) return extractor;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    self.postMessage({ type: 'status', state: 'loading', progress: 5, message: 'Loading Transformers runtime...' });
    const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2');

    env.allowLocalModels = false;
    env.useBrowserCache = true;

    extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
      quantized: true,
      progress_callback: (info) => {
        if (!info) return;
        const pct = typeof info.progress === 'number' ? Math.round(info.progress) : null;
        if (pct !== null) {
          self.postMessage({
            type: 'status',
            state: 'loading',
            progress: Math.max(8, Math.min(99, pct)),
            message: info.file ? `Caching ${info.file} (${pct}%)` : `Loading model (${pct}%)`
          });
        }
      }
    });

    self.postMessage({ type: 'status', state: 'ready', progress: 100, message: 'MiniLM-L6-v2 ready offline' });
    return extractor;
  })().catch((err) => {
    loadingPromise = null;
    extractor = null;
    throw err;
  });

  return loadingPromise;
}

async function embedText(text) {
  const pipe = await ensureModel();
  const clean = String(text || '').slice(0, 1200);
  const output = await pipe(clean, { pooling: 'mean', normalize: true });
  return Array.from(output.data);
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data || {};
  try {
    if (type === 'init') {
      await ensureModel();
      self.postMessage({ id, type: 'result', ok: true });
      return;
    }
    if (type === 'embedQuery') {
      const vector = await embedText(payload.text);
      self.postMessage({ id, type: 'result', ok: true, vector });
      return;
    }
    if (type === 'embedBatch') {
      const items = payload.items || [];
      const vectors = [];
      for (let i = 0; i < items.length; i++) {
        const vec = await embedText(items[i].text);
        vectors.push({ key: items[i].key, hash: items[i].hash, sourceType: items[i].sourceType, docId: items[i].docId, vector: vec });
        if (items.length > 3) {
          self.postMessage({
            type: 'status',
            state: 'indexing',
            progress: Math.round(((i + 1) / items.length) * 100),
            message: `Indexing ${i + 1} of ${items.length} local items...`
          });
        }
      }
      self.postMessage({ type: 'status', state: 'ready', progress: 100, message: 'MiniLM-L6-v2 indexed & ready' });
      self.postMessage({ id, type: 'result', ok: true, vectors });
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err?.message || 'Neural worker error' });
  }
};
