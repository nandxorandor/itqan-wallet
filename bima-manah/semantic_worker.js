/**
 * Bima Ma'nah (بما معناه) v3.0 — Client-Side Neural Embedding Web Worker
 * Runs Google's EmbeddingGemma-300M (q4 ONNX) locally inside the user's browser via Transformers.js v3.
 * Zero server, zero API key, zero hardcoded query rules, permanently cached in Browser Cache API.
 */

import { AutoTokenizer, AutoModel, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';

env.allowLocalModels = false;
env.useBrowserCache = true;

let tokenizer = null;
let model = null;
let meta = {
  model: 'onnx-community/embeddinggemma-300m-ONNX',
  dtype: 'q4',
  dims: 256,
  queryPrefix: 'task: search result | query: '
};
let activeDevice = 'wasm';
let isLoading = false;

async function detectPreferredDevice() {
  try {
    if (typeof navigator !== 'undefined' && navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch {}
  return 'wasm';
}

function sliceAndNormalize(fullVec, dims) {
  const out = new Float32Array(dims);
  let sumSq = 0;
  for (let d = 0; d < dims; d++) {
    const v = fullVec[d];
    out[d] = v;
    sumSq += v * v;
  }
  const inv = sumSq > 0 ? (1 / Math.sqrt(sumSq)) : 1;
  for (let d = 0; d < dims; d++) out[d] *= inv;
  return out;
}

async function initModel(incomingMeta) {
  if (model && tokenizer) {
    self.postMessage({ type: 'ready', device: activeDevice, model: meta.model, dims: meta.dims });
    return;
  }
  if (isLoading) return;
  isLoading = true;
  if (incomingMeta) meta = { ...meta, ...incomingMeta };

  const fileTotals = new Map();
  const fileLoaded = new Map();
  const onProgress = (ev) => {
    if (!ev) return;
    if (ev.status === 'progress' && ev.file) {
      if (ev.total) fileTotals.set(ev.file, ev.total);
      if (ev.loaded) fileLoaded.set(ev.file, ev.loaded);
      let tot = 0, lod = 0;
      for (const [f, t] of fileTotals.entries()) {
        tot += t;
        lod += Math.min(t, fileLoaded.get(f) || 0);
      }
      const pct = tot > 0 ? Math.min(99, Math.round((lod / tot) * 100)) : Math.round(ev.progress || 0);
      self.postMessage({
        type: 'progress',
        pct,
        loadedMB: (lod / 1048576).toFixed(1),
        totalMB: (tot / 1048576).toFixed(1),
        file: ev.file
      });
    } else if (ev.status === 'initiate' && ev.file) {
      self.postMessage({ type: 'status', text: `جارٍ تهيئة ${ev.file}...` });
    }
  };

  try {
    self.postMessage({ type: 'status', text: 'جارٍ تحميل نموذج الفهم الدلالي (EmbeddingGemma-300M • WASM)...' });
    tokenizer = await AutoTokenizer.from_pretrained(meta.model, { progress_callback: onProgress });

    // Use deterministic WASM SIMD backend (avoids Chrome WebGPU GatherBlockQuantized accuracy bug on q4!)
    activeDevice = 'wasm';
    model = await AutoModel.from_pretrained(meta.model, {
      dtype: meta.dtype,
      device: 'wasm',
      progress_callback: onProgress
    });

    isLoading = false;
    self.postMessage({ type: 'ready', device: activeDevice, model: meta.model, dims: meta.dims });
  } catch (err) {
    isLoading = false;
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === 'init') {
    await initModel(msg.meta);
    return;
  }
  if (msg.type === 'embed') {
    const { id, query } = msg;
    if (!model || !tokenizer) {
      self.postMessage({ type: 'embed_error', id, message: 'Neural model not ready yet' });
      return;
    }
    try {
      const t0 = performance.now();
      const inputs = await tokenizer([`${meta.queryPrefix}${query}`], {
        padding: true,
        truncation: true,
        max_length: 128
      });
      const out = await model(inputs);
      const vec = sliceAndNormalize(out.sentence_embedding.data, meta.dims);
      const ms = Math.round(performance.now() - t0);
      self.postMessage({ type: 'embed_result', id, vec, ms, device: activeDevice }, [vec.buffer]);
    } catch (err) {
      self.postMessage({ type: 'embed_error', id, message: err?.message || String(err) });
    }
  }
};
