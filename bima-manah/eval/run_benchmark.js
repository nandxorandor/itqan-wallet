#!/usr/bin/env node
/**
 * Bima Ma'nah (بما معناه) — Automated Golden Retrieval Benchmark
 * Runs all 41 community + thematic + colloquial + guardrail + English evaluation queries
 * and computes Pass Rate, Recall@1, Recall@3, Recall@5, MRR, Guard Pin Accuracy, and Zero-Leakage checks.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ENGINE_PATH = path.join(ROOT, 'lexicon_engine.js');
const CANON_PATH = path.join(ROOT, 'data', 'quran_canonical.json');
const UNWAN_PATH = path.join(ROOT, 'data', 'unwan.json');
const BRIDGE_PATH = path.join(ROOT, 'data', 'colloquial_bridge.json');
const QUERIES_PATH = path.join(__dirname, 'golden_queries.json');

global.window = {};
global.performance = { now: () => Number(process.hrtime.bigint()) / 1e6 };

eval(fs.readFileSync(ENGINE_PATH, 'utf8'));

const canonical = JSON.parse(fs.readFileSync(CANON_PATH, 'utf8'));
const unwan = fs.existsSync(UNWAN_PATH) ? JSON.parse(fs.readFileSync(UNWAN_PATH, 'utf8')) : null;
const bridge = fs.existsSync(BRIDGE_PATH) ? JSON.parse(fs.readFileSync(BRIDGE_PATH, 'utf8')) : null;

const tBuild0 = performance.now();
const engine = new window.BimaManahEngine(canonical, { unwanData: unwan, bridgeData: bridge });
const buildMs = Math.round(performance.now() - tBuild0);

const queries = JSON.parse(fs.readFileSync(QUERIES_PATH, 'utf8'));

let passed = 0;
let r1 = 0, r1Total = 0;
let r3 = 0, r3Total = 0;
let r5 = 0, r5Total = 0;
let mrrSum = 0;
let totalMs = 0;
const failures = [];
const groupStats = {};

for (const tc of queries) {
  const out = engine.searchLocal(tc.query, [], 10);
  totalMs += out.elapsedMs;
  const keys = out.results.map(r => `${r.surah}:${r.ayah}`);
  const top1 = keys.slice(0, 1);
  const top2 = keys.slice(0, 2);
  const top3 = keys.slice(0, 3);
  const top5 = keys.slice(0, 5);

  const errs = [];

  if (tc.expectGuard && !out.guard) {
    errs.push('expected NON_AYAH_GUARD to fire');
  }

  const targetPool = tc.expectTop1Any || tc.expectTop3Any || tc.expectTop5Any || tc.expectTop5All || [];
  let firstRank = 0;
  for (let i = 0; i < keys.length; i++) {
    if (targetPool.includes(keys[i])) {
      firstRank = i + 1;
      break;
    }
  }
  if (firstRank > 0) mrrSum += 1 / firstRank;

  if (tc.expectTop1Any) {
    r1Total++;
    if (tc.expectTop1Any.some(k => top1.includes(k))) r1++;
    else errs.push(`expected top1 in [${tc.expectTop1Any.join(', ')}], got ${top1[0] || 'NONE'}`);
  }
  if (tc.expectTop3Any) {
    r3Total++;
    if (tc.expectTop3Any.some(k => top3.includes(k))) r3++;
    else errs.push(`expected top3 to include any of [${tc.expectTop3Any.join(', ')}], got [${top3.join(', ')}]`);
  }
  if (tc.expectTop3All) {
    const missing = tc.expectTop3All.filter(k => !top3.includes(k));
    if (missing.length) errs.push(`expected top3 to include ALL [${tc.expectTop3All.join(', ')}], missing [${missing.join(', ')}]`);
  }
  if (tc.expectTop5Any) {
    r5Total++;
    if (tc.expectTop5Any.some(k => top5.includes(k))) r5++;
    else errs.push(`expected top5 to include any of [${tc.expectTop5Any.join(', ')}], got [${top5.join(', ')}]`);
  }
  if (tc.expectTop5All) {
    const missing = tc.expectTop5All.filter(k => !top5.includes(k));
    if (missing.length) errs.push(`expected top5 to include ALL [${tc.expectTop5All.join(', ')}], missing [${missing.join(', ')}]`);
  }
  if (tc.forbidTop2) {
    const bad = tc.forbidTop2.filter(k => top2.includes(k));
    if (bad.length) errs.push(`forbidden hit in top2: [${bad.join(', ')}]`);
  }
  if (tc.forbidTop5) {
    const bad = tc.forbidTop5.filter(k => top5.includes(k));
    if (bad.length) errs.push(`forbidden hit in top5: [${bad.join(', ')}]`);
  }
  if (tc.forbidAllPrimary) {
    const bad = tc.forbidAllPrimary.filter(k => keys.includes(k));
    if (bad.length) errs.push(`forbidden noise leaked into primary results: [${bad.join(', ')}]`);
  }

  // Verify 100% canonical integrity on every result
  for (const r of out.results) {
    const c = engine.resolveCanonical(r.surah, r.ayah);
    if (!c || c.uthmani !== r.uthmani) {
      errs.push(`canonical mismatch on ${r.surah}:${r.ayah}`);
    }
  }

  groupStats[tc.group] = groupStats[tc.group] || { pass: 0, total: 0 };
  groupStats[tc.group].total++;
  if (errs.length === 0) {
    passed++;
    groupStats[tc.group].pass++;
  } else {
    failures.push({ id: tc.id, query: tc.query, top5, errs });
  }
}

console.log('==============================================================');
console.log(`Bima Ma'nah Retrieval Benchmark (${queries.length} queries)`);
console.log(`Index build: ${buildMs} ms | Avg search: ${(totalMs / queries.length).toFixed(1)} ms`);
console.log('--------------------------------------------------------------');
console.log(`OVERALL PASS: ${passed}/${queries.length} (${((passed / queries.length) * 100).toFixed(1)}%)`);
console.log(`MRR@10      : ${(mrrSum / queries.length).toFixed(3)}`);
if (r1Total) console.log(`Top-1 Acc   : ${r1}/${r1Total} (${((r1 / r1Total) * 100).toFixed(1)}%)`);
if (r3Total) console.log(`Top-3 Recall: ${r3}/${r3Total} (${((r3 / r3Total) * 100).toFixed(1)}%)`);
if (r5Total) console.log(`Top-5 Recall: ${r5}/${r5Total} (${((r5 / r5Total) * 100).toFixed(1)}%)`);
console.log('--------------------------------------------------------------');
for (const [g, st] of Object.entries(groupStats)) {
  console.log(`  [${g.padEnd(16)}] ${st.pass}/${st.total} (${((st.pass / st.total) * 100).toFixed(0)}%)`);
}
if (failures.length) {
  console.log('--------------------------------------------------------------');
  console.log(`FAILURES (${failures.length}):`);
  for (const f of failures) {
    console.log(`  ✗ ${f.id}: "${f.query}"`);
    console.log(`      top5=[${f.top5.join(', ')}]`);
    for (const e of f.errs) console.log(`      - ${e}`);
  }
}
console.log('==============================================================');
process.exit(failures.length ? 1 : 0);
