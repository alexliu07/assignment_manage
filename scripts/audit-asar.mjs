// Audits dist-win/win-unpacked/resources/app.asar to ensure required runtime files
// are packed and NO private user session/credential data is leaked into builds.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const asarPath = path.resolve(__dirname, '../dist-win/win-unpacked/resources/app.asar');

if (!fs.existsSync(asarPath)) {
  console.error(`Missing app.asar at ${asarPath}`);
  process.exit(1);
}

const fd = fs.openSync(asarPath, 'r');
const hdr = Buffer.alloc(16);
fs.readSync(fd, hdr, 0, 16, 0);
const jsonLen = hdr.readUInt32LE(12);
const jsonBuf = Buffer.alloc(jsonLen);
fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
fs.closeSync(fd);

const header = JSON.parse(jsonBuf.toString('utf8'));
const entries = [];
(function walk(node, prefix = '') {
  if (!node?.files) return;
  for (const [k, v] of Object.entries(node.files)) {
    const rel = prefix ? `${prefix}/${k}` : k;
    entries.push(rel);
    if (v.files) walk(v, rel);
  }
})(header);

const required = ['package.json', 'electron/main.js', 'server/index.js', 'client/dist/index.html'];
const missing = required.filter((r) => !entries.includes(r));
if (missing.length > 0) {
  console.error('Missing required files in app.asar:', missing);
  process.exit(1);
}

const forbidden = entries.filter(
  (e) =>
    e === 'data' ||
    e.startsWith('data/') ||
    e.includes('sessions.json') ||
    e.includes('.keystore') ||
    e.includes('nju-hub-data')
);
if (forbidden.length > 0) {
  console.error('Privacy leak! Forbidden files found in app.asar:', forbidden);
  process.exit(1);
}

console.log(`ASAR audit passed: ${entries.length} entries, all required files present, zero private files.`);
