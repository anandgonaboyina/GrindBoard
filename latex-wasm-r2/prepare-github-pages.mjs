#!/usr/bin/env node
/**
 * Prepares downloaded BusyTeX assets for FREE GitHub Pages hosting (no credit card required).
 * Splits any file larger than 45 MB (such as texlive-basic/recommended/extra.data) into
 * Git-friendly .part000 chunks (well under GitHub's 100 MB limit) and writes manifest.json + .nojekyll.
 *
 * Usage:
 *   node latex-wasm-r2/prepare-github-pages.mjs
 *   node latex-wasm-r2/prepare-github-pages.mjs <optional-custom-output-dir>
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SRC_DIR = path.join(__dirname, 'dist', 'busytex');
const TARGET_ROOT = process.argv[2]
  ? path.resolve(process.cwd(), process.argv[2])
  : path.join(__dirname, 'github-pages-cdn');
const TARGET_BUSYTEX = path.join(TARGET_ROOT, 'busytex');

const MAX_CHUNK_BYTES = 45 * 1024 * 1024; // 45 MB (safe below GitHub 50 MB warning & 100 MB hard limit)

if (!fs.existsSync(SRC_DIR)) {
  console.error('Source files missing. First run: node latex-wasm-r2/download-assets.mjs');
  process.exit(1);
}

fs.rmSync(TARGET_BUSYTEX, { recursive: true, force: true });
fs.mkdirSync(TARGET_BUSYTEX, { recursive: true });
fs.writeFileSync(path.join(TARGET_ROOT, '.nojekyll'), '');

const sourceFiles = fs
  .readdirSync(SRC_DIR)
  .filter((f) => fs.statSync(path.join(SRC_DIR, f)).isFile() && f !== 'manifest.json');

const texlivePackages = sourceFiles
  .filter((f) => /^texlive-.*\.js$/i.test(f) && sourceFiles.includes(f.replace(/\.js$/, '.data')))
  .sort((a, b) => {
    if (a === 'texlive-basic.js') return -1;
    if (b === 'texlive-basic.js') return 1;
    return a.localeCompare(b);
  });

const preloadPackages = texlivePackages.includes('texlive-basic.js')
  ? ['texlive-basic.js']
  : texlivePackages.slice(0, 1);
const catalogPackages = texlivePackages.filter((p) => !preloadPackages.includes(p));

const chunks = {};
const manifestFiles = [];

console.log(`Preparing GitHub Pages bundle in: ${TARGET_ROOT}\n`);

for (const name of sourceFiles) {
  const srcPath = path.join(SRC_DIR, name);
  const stat = fs.statSync(srcPath);
  manifestFiles.push({ name, size: stat.size });

  if (stat.size <= MAX_CHUNK_BYTES) {
    fs.copyFileSync(srcPath, path.join(TARGET_BUSYTEX, name));
    console.log(`  Copied ${name} (${(stat.size / 1048576).toFixed(2)} MB)`);
  } else {
    const fd = fs.openSync(srcPath, 'r');
    const partNames = [];
    let offset = 0;
    let partIdx = 0;
    const buf = Buffer.allocUnsafe(Math.min(MAX_CHUNK_BYTES, stat.size));

    try {
      while (offset < stat.size) {
        const toRead = Math.min(MAX_CHUNK_BYTES, stat.size - offset);
        const bytesRead = fs.readSync(fd, buf, 0, toRead, offset);
        if (bytesRead <= 0) break;
        const partName = `${name}.part${String(partIdx).padStart(3, '0')}`;
        fs.writeFileSync(path.join(TARGET_BUSYTEX, partName), buf.subarray(0, bytesRead));
        partNames.push(partName);
        offset += bytesRead;
        partIdx++;
      }
    } finally {
      fs.closeSync(fd);
    }

    chunks[name] = partNames;
    console.log(`  Split  ${name} (${(stat.size / 1048576).toFixed(2)} MB) -> ${partNames.length} chunks (<= 45 MB each)`);
  }
}

const manifest = {
  version: Date.now(),
  generatedAt: new Date().toISOString(),
  preloadPackages,
  catalogPackages,
  dataPackages: preloadPackages,
  chunks,
  files: manifestFiles,
};

fs.writeFileSync(path.join(TARGET_BUSYTEX, 'manifest.json'), JSON.stringify(manifest, null, 2));

console.log('\n✓ Ready for GitHub Pages!');
console.log(`Folder to push as a new PUBLIC GitHub repo: ${TARGET_ROOT}`);
console.log('No file exceeds 45 MB, so standard `git push` succeeds cleanly.');
