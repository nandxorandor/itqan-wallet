#!/usr/bin/env node
/**
 * Builds pre-computed, Waqf-clause-aware, per-chunk int8-quantized Matryoshka (256d)
 * semantic embeddings for ALL 6,236 canonical Quran ayat using Google's
 * `onnx-community/embeddinggemma-300m-ONNX` (dtype: q4, official `sentence_embedding` head).
 *
 * Purely structural Quranic NLP — ZERO hardcoded query rules:
 *  - Every ayah gets 1 full-context vector (Al-Unwan topic + Uthmani clean + Tafsir Muyassar + canonical en.sahih)
 *  - Every multi-clause ayah automatically splits on Uthmani Waqf marks [ۖ ۚ ۗ ۘ ۙ] so key clauses inside long
 *    verses (e.g., 2:286, 4:11, 65:2, 13:11, 2:256, 49:12) are never diluted by surrounding sentences!
 *
 * Binary format BMV2 (~3.2 MB total):
 *  - 16B header: 'BMV2' + uint32 chunkCount + uint32 dims(256) + uint32 ayahCount(6236)
 *  - Uint16Array(chunkCount): parent ayahIdx (0..6235)
 *  - Float32Array(chunkCount): per-chunk int8 scale
 *  - Int8Array(chunkCount * dims): quantized unit vectors
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const EMBEDDER_DIR = process.env.BIMA_EMBEDDER_DIR || 'C:/Users/msicu/.gemini/antigravity/scratch/bima-manah-embedder';

const require = createRequire(import.meta.url);
let transformersModPath;
try {
  transformersModPath = require.resolve('@huggingface/transformers');
} catch {
  transformersModPath = path.join(EMBEDDER_DIR, 'node_modules', '@huggingface', 'transformers', 'dist', 'transformers.node.mjs');
}
const { AutoTokenizer, AutoModel, env } = await import('file:///' + transformersModPath.replace(/\\/g, '/'));

const MODEL_ID = 'onnx-community/embeddinggemma-300m-ONNX';
const DTYPE = 'q4';
const FULL_DIMS = 768;
const MRL_DIMS = 256;
const BATCH_SIZE = Number(process.env.EMBED_BATCH || 32);
const MAX_LENGTH = 256;
const QUERY_PREFIX = 'task: search result | query: ';

function buildUnwanLookup(unwanData) {
  const map = new Map();
  if (!unwanData || !Array.isArray(unwanData.topics)) return map;
  for (const t of unwanData.topics) {
    const s = Number(t.surah);
    const parentTitle = t.title || '';
    if (Array.isArray(t.parts) && t.parts.length) {
      for (const p of t.parts) {
        const label = p.title && p.title !== parentTitle ? `${p.title} — ${parentTitle}` : (p.title || parentTitle);
        for (let a = Number(p.from); a <= Number(p.to); a++) map.set(`${s}:${a}`, label);
      }
    } else {
      for (let a = Number(t.from); a <= Number(t.to); a++) map.set(`${s}:${a}`, parentTitle);
    }
  }
  return map;
}

function buildEnglishLookup() {
  const map = new Map();
  const enPath = path.join(EMBEDDER_DIR, 'en_sahih.json');
  if (!fs.existsSync(enPath)) return map;
  const raw = JSON.parse(fs.readFileSync(enPath, 'utf8'));
  const surahs = raw?.data?.surahs || [];
  for (const s of surahs) {
    for (const a of (s.ayahs || [])) {
      map.set(`${s.number}:${a.numberInSurah}`, String(a.text || '').trim());
    }
  }
  return map;
}

function sliceAndNormalize(fullVec, offset, targetDims) {
  const out = new Float32Array(targetDims);
  let sumSq = 0;
  for (let d = 0; d < targetDims; d++) {
    const v = fullVec[offset + d];
    out[d] = v;
    sumSq += v * v;
  }
  const inv = sumSq > 0 ? (1 / Math.sqrt(sumSq)) : 1;
  for (let d = 0; d < targetDims; d++) out[d] *= inv;
  return out;
}

async function main() {
  const t0 = Date.now();
  const canonical = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'quran_canonical.json'), 'utf8'));
  const unwan = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'unwan.json'), 'utf8'));

  const surahMap = new Map(canonical.surahs.map(s => [s[0], s[1].replace(/^سُورَةُ\s+/, '')]));
  const unwanMap = buildUnwanLookup(unwan);
  const enMap = buildEnglishLookup();
  console.log(`Loaded canonical Quran (${canonical.ayat.length} ayat), Al-Unwan v${unwan.version}, en.sahih (${enMap.size} ayat).`);

  // Build structural chunks: 1 full ayah+tafsir+en chunk + natural Quranic Waqf clauses [ۖ ۚ ۗ ۘ ۙ]
  const chunks = []; // { ayahIdx, text }
  const ayahCount = canonical.ayat.length;

  for (let i = 0; i < ayahCount; i++) {
    const [s, a, , , clean, muyassar] = canonical.ayat[i];
    const sName = surahMap.get(s) || '';
    const topic = unwanMap.get(`${s}:${a}`) || `سورة ${sName}`;
    const enTxt = enMap.get(`${s}:${a}`) || '';
    const tafShort = String(muyassar || '').slice(0, 260);
    const enPart = enTxt ? ` | ${enTxt.slice(0, 220)}` : '';

    // Chunk A: Full ayah context (topic + clean ayah + tafsir + authentic en.sahih)
    chunks.push({
      ayahIdx: i,
      text: `title: ${topic} | text: ${clean} — ${tafShort}${enPart}`
    });

    // Chunk B..k: Natural Quranic Waqf clauses for multi-clause ayat (prevents long-verse dilution!)
    const clauses = String(clean || '')
      .split(/[ۖۚۗۘۙ]/)
      .map(c => c.trim())
      .filter(c => c.length >= 14);
    if (clauses.length > 1) {
      for (const cl of clauses) {
        chunks.push({
          ayahIdx: i,
          text: `title: سورة ${sName} | text: ${cl}`
        });
      }
    }
  }

  const chunkCount = chunks.length;
  console.log(`Prepared ${chunkCount} structural chunks (${ayahCount} full + ${chunkCount - ayahCount} Waqf clauses).`);

  env.cacheDir = path.join(EMBEDDER_DIR, '.cache');
  const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID);
  const preferredDevice = process.env.EMBED_DEVICE || (process.platform === 'win32' ? 'dml' : 'cpu');
  let model;
  try {
    model = await AutoModel.from_pretrained(MODEL_ID, { dtype: DTYPE, device: preferredDevice });
    console.log(`Loaded ${MODEL_ID} on device=${preferredDevice} (length-bucketed batch=${BATCH_SIZE}).`);
  } catch {
    model = await AutoModel.from_pretrained(MODEL_ID, { dtype: DTYPE, device: 'cpu' });
    console.log(`Loaded ${MODEL_ID} on device=cpu (length-bucketed batch=${BATCH_SIZE}).`);
  }

  // Length-bucketed ordering for maximum GPU throughput
  const order = Array.from({ length: chunkCount }, (_, i) => i).sort((a, b) => chunks[a].text.length - chunks[b].text.length);

  const parentAyahIdxs = new Uint16Array(chunkCount);
  const scales = new Float32Array(chunkCount);
  const int8Buf = new Int8Array(chunkCount * MRL_DIMS);
  let maxErr = 0;

  for (let i = 0; i < chunkCount; i++) parentAyahIdxs[i] = chunks[i].ayahIdx;

  for (let start = 0; start < chunkCount; start += BATCH_SIZE) {
    const end = Math.min(chunkCount, start + BATCH_SIZE);
    const idxs = order.slice(start, end);
    const batch = idxs.map(i => chunks[i].text);
    const inputs = await tokenizer(batch, { padding: true, truncation: true, max_length: MAX_LENGTH });
    const output = await model(inputs);
    const se = output.sentence_embedding.data;

    for (let b = 0; b < idxs.length; b++) {
      const cIdx = idxs[b];
      const vec = sliceAndNormalize(se, b * FULL_DIMS, MRL_DIMS);
      const dstOff = cIdx * MRL_DIMS;

      let maxAbs = 0;
      for (let d = 0; d < MRL_DIMS; d++) {
        const av = Math.abs(vec[d]);
        if (av > maxAbs) maxAbs = av;
      }
      const scale = maxAbs > 0 ? (maxAbs / 127) : 1e-6;
      scales[cIdx] = scale;

      for (let d = 0; d < MRL_DIMS; d++) {
        const q = Math.max(-127, Math.min(127, Math.round(vec[d] / scale)));
        int8Buf[dstOff + d] = q;
        const err = Math.abs(vec[d] - q * scale);
        if (err > maxErr) maxErr = err;
      }
    }

    if (end % 1024 === 0 || end === chunkCount) {
      const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
      const pct = ((end / chunkCount) * 100).toFixed(1);
      console.log(`  [${pct}%] ${end}/${chunkCount} chunks embedded (${elapsedSec}s)`);
    }
  }

  // Write BMV2 binary (4-byte align Float32Array scales after Uint16Array parentIdxs!)
  const headerBuf = Buffer.alloc(16);
  headerBuf.write('BMV2', 0, 4, 'ascii');
  headerBuf.writeUInt32LE(chunkCount, 4);
  headerBuf.writeUInt32LE(MRL_DIMS, 8);
  headerBuf.writeUInt32LE(ayahCount, 12);

  const parentBytes = Buffer.from(parentAyahIdxs.buffer, parentAyahIdxs.byteOffset, parentAyahIdxs.byteLength);
  const padLen = (4 - (parentBytes.length % 4)) % 4;
  const padBuf = Buffer.alloc(padLen);

  const outBinPath = path.join(DATA_DIR, 'quran_embeddings_i8.bin');
  const fullBuf = Buffer.concat([
    headerBuf,
    parentBytes,
    padBuf,
    Buffer.from(scales.buffer, scales.byteOffset, scales.byteLength),
    Buffer.from(int8Buf.buffer, int8Buf.byteOffset, int8Buf.byteLength)
  ]);
  fs.writeFileSync(outBinPath, fullBuf);

  const meta = {
    format: 'BMV2',
    model: MODEL_ID,
    dtype: DTYPE,
    outputKey: 'sentence_embedding',
    fullDims: FULL_DIMS,
    dims: MRL_DIMS,
    queryPrefix: QUERY_PREFIX,
    ayahCount,
    chunkCount,
    waqfClauses: chunkCount - ayahCount,
    includesEnglishSahih: enMap.size > 0,
    bytes: fullBuf.length,
    maxQuantError: Number(maxErr.toFixed(6)),
    unwanVersion: unwan.version || null,
    generatedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(DATA_DIR, 'quran_embeddings_meta.json'), JSON.stringify(meta, null, 2), 'utf8');

  console.log(`\nDONE! Saved ${outBinPath} (${(fullBuf.length / 1048576).toFixed(2)} MB, ${chunkCount} chunks, maxQuantErr=${meta.maxQuantError}) in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
}

main().catch(err => {
  console.error('BMV2 EmbeddingGemma build failed:', err);
  process.exit(1);
});
