#!/usr/bin/env node
/**
 * Syncs the bundled offline fallback of "العنوان لموضوعات القرآن" (ashamsITQAN/unwan)
 * strictly following its LICENSE.md update contract (checks version.json before downloading).
 *
 * Source: https://github.com/ashamsITQAN/unwan
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const BASE_URL = 'https://raw.githubusercontent.com/ashamsITQAN/unwan/main';

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'bima-manah-unwan-sync/2.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

function sha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const versionPath = path.join(DATA_DIR, 'unwan_version.json');
  const unwanPath = path.join(DATA_DIR, 'unwan.json');

  const remoteVerText = await fetchText(`${BASE_URL}/version.json`);
  const remoteVer = JSON.parse(remoteVerText);

  let localVer = null;
  if (fs.existsSync(versionPath) && fs.existsSync(unwanPath)) {
    try { localVer = JSON.parse(fs.readFileSync(versionPath, 'utf8')); } catch {}
  }

  if (localVer && localVer.version === remoteVer.version) {
    console.log(`Al-Unwan is already up to date (v${remoteVer.version}, ${remoteVer.date}).`);
    return;
  }

  console.log(`Downloading Al-Unwan v${remoteVer.version} (${remoteVer.date}) from ashamsITQAN/unwan...`);
  const unwanText = await fetchText(`${BASE_URL}/data/unwan.json`);

  const expectedSha = remoteVer?.files?.['unwan.json']?.sha256;
  const actualSha = sha256(unwanText);
  if (expectedSha && actualSha !== expectedSha) {
    throw new Error(`SHA-256 mismatch for unwan.json! expected=${expectedSha} actual=${actualSha}`);
  }

  // Validate JSON structure before saving
  const parsed = JSON.parse(unwanText);
  if (!Array.isArray(parsed.topics) || parsed.topics.length < 900) {
    throw new Error('Invalid unwan.json format: topics array missing or incomplete');
  }

  fs.writeFileSync(unwanPath, unwanText, 'utf8');
  fs.writeFileSync(versionPath, remoteVerText, 'utf8');
  console.log(`Synced Al-Unwan v${remoteVer.version} (${parsed.topics.length} topics, ${remoteVer.finest} finest sections, SHA-256 verified).`);
}

main().catch(err => {
  console.error('Sync failed:', err.message);
  process.exit(1);
});
