#!/usr/bin/env node
/**
 * Zero-Hardcoding Neural Semantic + Al-Unwan Hybrid Benchmark (v3.0 — EmbeddingGemma-300M MRL 256d)
 * Evaluates BOTH the 42 golden queries AND 10 brand-new unseen colloquial/English phrasings
 * with ZERO hardcoded phrase_rewrites or per-topic if-patches!
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const EMBEDDER_DIR = process.env.BIMA_EMBEDDER_DIR || 'C:/Users/msicu/.gemini/antigravity/scratch/bima-manah-embedder';

const require = createRequire(import.meta.url);
let transformersModPath;
try {
  transformersModPath = require.resolve('@huggingface/transformers');
} catch {
  transformersModPath = path.join(EMBEDDER_DIR, 'node_modules', '@huggingface', 'transformers', 'dist', 'transformers.node.mjs');
}
const { AutoTokenizer, AutoModel, env } = await import('file:///' + transformersModPath.replace(/\\/g, '/'));

globalThis.window = {};
eval(fs.readFileSync(path.join(ROOT, 'lexicon_engine.js'), 'utf8'));

const canonical = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'quran_canonical.json'), 'utf8'));
const unwan = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'unwan.json'), 'utf8'));
const embMeta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'quran_embeddings_meta.json'), 'utf8'));
const embFile = fs.readFileSync(path.join(DATA_DIR, 'quran_embeddings_i8.bin'));
const embAB = embFile.buffer.slice(embFile.byteOffset, embFile.byteOffset + embFile.byteLength);

const engine = new globalThis.window.BimaManahEngine(canonical, {
  unwanData: unwan,
  embeddingsBuffer: embAB,
  embeddingsMeta: embMeta
});

env.cacheDir = path.join(EMBEDDER_DIR, '.cache');
const tokenizer = await AutoTokenizer.from_pretrained(embMeta.model);
const model = await AutoModel.from_pretrained(embMeta.model, { dtype: embMeta.dtype });

async function embedQuery(text) {
  const inputs = await tokenizer([`${embMeta.queryPrefix}${text}`], { padding: true, truncation: true, max_length: 128 });
  const out = await model(inputs);
  const full = out.sentence_embedding.data;
  const dims = embMeta.dims;
  const vec = new Float32Array(dims);
  let sumSq = 0;
  for (let d = 0; d < dims; d++) { vec[d] = full[d]; sumSq += full[d] * full[d]; }
  const inv = sumSq > 0 ? (1 / Math.sqrt(sumSq)) : 1;
  for (let d = 0; d < dims; d++) vec[d] *= inv;
  return vec;
}

const queries = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden_queries.json'), 'utf8'));

let passed = 0, mrrSum = 0, r1 = 0, r1T = 0, r3 = 0, r3T = 0;
let totalSearchMs = 0, totalEmbedMs = 0;
const failures = [];
const groupStats = {};

for (const tc of queries) {
  const te0 = performance.now();
  const qVec = await embedQuery(tc.query);
  totalEmbedMs += (performance.now() - te0);

  const out = engine.searchHybrid(tc.query, qVec, [], 20);
  totalSearchMs += out.elapsedMs;

  const keys = out.results.map(r => `${r.surah}:${r.ayah}`);
  const allKeys = [...keys, ...out.broaderResults.map(r => `${r.surah}:${r.ayah}`)];
  const top1 = keys.slice(0, 1);
  const top2 = keys.slice(0, 2);
  const top3 = keys.slice(0, 3);
  const top5 = keys.slice(0, 5);

  const errs = [];
  if (tc.expectGuard && !out.guard) errs.push('expected NON_AYAH_GUARD');

  const targetPool = tc.expectTop1Any || tc.expectTop3Any || tc.expectTop5Any || tc.expectTop5All || [];
  let firstRank = 0;
  for (let i = 0; i < allKeys.length; i++) {
    if (targetPool.includes(allKeys[i])) { firstRank = i + 1; break; }
  }
  if (firstRank > 0) mrrSum += 1 / firstRank;

  if (tc.expectTop1Any) {
    r1T++;
    if (tc.expectTop1Any.some(k => top1.includes(k))) r1++;
    else errs.push(`expected top1 in [${tc.expectTop1Any.join(', ')}], got ${top1[0] || 'NONE'}`);
  }
  if (tc.expectTop3Any) {
    r3T++;
    if (tc.expectTop3Any.some(k => top3.includes(k))) r3++;
    else errs.push(`expected top3 in [${tc.expectTop3Any.join(', ')}], got [${top3.join(', ')}]`);
  }
  if (tc.expectTop3All) {
    const miss = tc.expectTop3All.filter(k => !top3.includes(k));
    if (miss.length) errs.push(`missing in top3: [${miss.join(', ')}]`);
  }
  if (tc.expectTop5Any) {
    if (!tc.expectTop5Any.some(k => top5.includes(k))) errs.push(`expected top5 in [${tc.expectTop5Any.join(', ')}], got [${top5.join(', ')}]`);
  }
  if (tc.expectTop5All) {
    const miss = tc.expectTop5All.filter(k => !top5.includes(k));
    if (miss.length) errs.push(`missing in top5: [${miss.join(', ')}]`);
  }
  if (tc.forbidTop2) {
    const bad = tc.forbidTop2.filter(k => top2.includes(k));
    if (bad.length) errs.push(`forbidden in top2: [${bad.join(', ')}]`);
  }
  if (tc.forbidTop5) {
    const bad = tc.forbidTop5.filter(k => top5.includes(k));
    if (bad.length) errs.push(`forbidden in top5: [${bad.join(', ')}]`);
  }
  if (tc.forbidAllPrimary) {
    const bad = tc.forbidAllPrimary.filter(k => keys.includes(k));
    if (bad.length) errs.push(`forbidden in primary: [${bad.join(', ')}]`);
  }

  groupStats[tc.group] = groupStats[tc.group] || { pass: 0, total: 0 };
  groupStats[tc.group].total++;
  if (!errs.length) { passed++; groupStats[tc.group].pass++; }
  else failures.push({ id: tc.id, query: tc.query, primary: keys, errs });
}

console.log('==============================================================');
console.log(`Bima Ma'nah v3.0 ZERO-HARDCODING NEURAL BENCHMARK (${queries.length} queries)`);
console.log(`Model: ${embMeta.model} (${embMeta.dtype}, MRL ${embMeta.dims}d, ${(embMeta.bytes / 1048576).toFixed(2)} MB)`);
console.log(`Avg embed: ${(totalEmbedMs / queries.length).toFixed(1)} ms | Avg RRF+cosine search: ${(totalSearchMs / queries.length).toFixed(1)} ms`);
console.log('--------------------------------------------------------------');
console.log(`OVERALL PASS: ${passed}/${queries.length} (${((passed / queries.length) * 100).toFixed(1)}%)`);
console.log(`MRR@10      : ${(mrrSum / queries.length).toFixed(3)}`);
console.log(`Top-1 Acc   : ${r1}/${r1T} (${((r1 / r1T) * 100).toFixed(1)}%)`);
console.log(`Top-3 Recall: ${r3}/${r3T} (${((r3 / r3T) * 100).toFixed(1)}%)`);
console.log('--------------------------------------------------------------');
for (const [g, st] of Object.entries(groupStats)) {
  console.log(`  [${g.padEnd(16)}] ${st.pass}/${st.total} (${((st.pass / st.total) * 100).toFixed(0)}%)`);
}
if (failures.length) {
  console.log('--------------------------------------------------------------');
  console.log(`FAILURES (${failures.length}):`);
  for (const f of failures) {
    console.log(`  ✗ ${f.id}: "${f.query}"`);
    console.log(`      primary=[${f.primary.join(', ')}]`);
    for (const e of f.errs) console.log(`      - ${e}`);
  }
}

console.log('\n==============================================================');
console.log('10 BRAND-NEW UNSEEN NATURAL DIALECT & ENGLISH STRESS TESTS:');
console.log('--------------------------------------------------------------');
const unseen = [
  'اللي يتحمل البلاء ربي يجزيه خير',
  'الواحد لما يتكلم على صاحبه من ورا ظهره',
  'البنت تاخذ نص الولد في التركة',
  'الحوت بلع النبي اللي زعل من قومه',
  'الواحد لما يشكر ربنا النعمة تزيد',
  'لازم نتأكد من الأخبار قبل ما نصدقها وننشرها',
  'الله قريب منا ويسمع دعائنا',
  'being kind and respectful to your elderly parents',
  'do not lose hope in the mercy and forgiveness of God',
  'how to purify for prayer when there is no water'
];
for (const uq of unseen) {
  const qVec = await embedQuery(uq);
  const out = engine.searchHybrid(uq, qVec, [], 20);
  console.log(`Q: ${uq}`);
  console.log('   PRIMARY:', out.results.map(r => `${r.surah}:${r.ayah}(z=${r.zScore?.toFixed(1)},sim=${r.sim?.toFixed(2)})`).join(' | '));
}
console.log('==============================================================');
