#!/usr/bin/env node
// Builds Tempo-source.zip from an explicit allowlist. It never zips the whole
// working folder: dependencies, build output, installers, reports and
// environment files are excluded by construction, then the archive is
// re-read and asserted before it is kept.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(root, 'Tempo-source.zip');

// Directories that are included in full (recursively).
const INCLUDE_DIRS = ['.github', 'docs', 'electron', 'marketing', 'desktop-assets', 'public', 'scripts', 'src', 'tests'];
// Root files that are included when present.
const INCLUDE_ROOT_FILES = [
  '.editorconfig', '.gitignore', '.nvmrc', 'AGENTS.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'LICENSE', 'README.md',
  'SECURITY.md', 'HANDOFF.md', 'electron-builder.yml', 'eslint.config.js', 'index.html', 'package-lock.json', 'package.json',
  'playwright.config.ts', 'tsconfig.json', 'vite.config.ts', 'vitest.config.ts',
];

// Any path containing one of these segments (or matching an extension) is refused.
const FORBIDDEN_SEGMENTS = new Set(['node_modules', 'dist', 'release', 'test-results', 'playwright-report', '.git', '.vite', 'coverage']);
const FORBIDDEN_NAMES = [/^\.env/i, /\.dev\.vars$/i, /\.log$/i, /^wrangler\.jsonc$/i, /^freecode\.jsonc$/i, /\.zip$/i, /\.pem$/i, /\.p12$/i, /\.key$/i, /^\.DS_Store$/];

function isForbidden(relative) {
  const parts = relative.split('/');
  if (parts.some((part) => FORBIDDEN_SEGMENTS.has(part))) return true;
  return FORBIDDEN_NAMES.some((pattern) => pattern.test(parts[parts.length - 1]));
}

function walk(dir, prefix, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = `${prefix}/${entry.name}`;
    if (isForbidden(relative)) continue;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(absolute, relative, files);
    else if (entry.isFile()) files.push(relative);
  }
}

function collect() {
  const files = [];
  for (const dir of INCLUDE_DIRS) {
    const absolute = path.join(root, dir);
    if (fs.existsSync(absolute) && fs.statSync(absolute).isDirectory()) walk(absolute, dir, files);
  }
  for (const file of INCLUDE_ROOT_FILES) {
    const absolute = path.join(root, file);
    if (fs.existsSync(absolute) && fs.statSync(absolute).isFile()) files.push(file);
  }
  return [...new Set(files)].sort();
}

// ---- Minimal deterministic ZIP writer (deflate, fixed timestamp) ----
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2);
  const day = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  return { time, day };
}

function buildZip(entries, when) {
  const { time, day } = dosDateTime(when);
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = entry.data;
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const stored = deflated.length >= raw.length;
    const data = stored ? raw : deflated;
    const method = stored ? 0 : 8;
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4); // made by: UNIX, v3.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + data.length;
  }
  const centralSize = centrals.reduce((sum, buffer) => sum + buffer.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** Reads file names back out of the archive's central directory. */
function listZipNames(buffer) {
  let eocd = buffer.length - 22;
  while (eocd >= 0 && buffer.readUInt32LE(eocd) !== 0x06054b50) eocd -= 1;
  if (eocd < 0) throw new Error('ZIP end-of-central-directory record not found.');
  const count = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  const names = [];
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Corrupt central directory entry.');
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    names.push(buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8'));
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

function main() {
  const files = collect();
  if (files.length === 0) throw new Error('Nothing to zip.');
  const entries = files.map((name) => ({ name, data: fs.readFileSync(path.join(root, name)) }));
  const buffer = buildZip(entries, new Date(Date.UTC(2026, 11, 21, 12, 0, 0)));
  fs.writeFileSync(OUTPUT, buffer);

  // ---- Verify the written archive ----
  const reread = fs.readFileSync(OUTPUT);
  const listed = listZipNames(reread);
  if (listed.length !== files.length) throw new Error(`Archive lists ${listed.length} entries but ${files.length} were added.`);
  for (const name of listed) {
    if (isForbidden(name)) throw new Error(`Forbidden path inside archive: ${name}`);
    if (!files.includes(name)) throw new Error(`Unexpected archive entry: ${name}`);
  }
  const rawSize = entries.reduce((sum, entry) => sum + entry.data.length, 0);
  console.log(`Tempo-source.zip written: ${listed.length} files, ${(reread.length / 1024).toFixed(1)} KB compressed, ${(rawSize / 1024).toFixed(1)} KB raw.`);
  console.log('Top-level entries: ' + [...new Set(listed.map((name) => name.split('/')[0]))].sort().join(', '));
}

main();
