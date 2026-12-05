#!/usr/bin/env node
/**
 * Downloads BusyTeX WebAssembly + TeX Live data assets into ./latex-wasm-r2/dist/busytex
 * for uploading to Cloudflare R2 (kept outside Vercel deployment).
 *
 * Usage:
 *   node latex-wasm-r2/download-assets.mjs
 *   node latex-wasm-r2/download-assets.mjs --with-extra
 *
 * --with-extra also attempts to fetch upstream busytex extra TeX Live packages
 * (tikz, forest, tcolorbox, listings, etc.) if available on busytex releases.
 */

import fs from 'fs';
import path from 'path';
import https from 'https';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { downloadAssets } = require('../node_modules/texlyre-busytex/scripts/download-assets.cjs');

const ROOT_DIR = path.resolve(__dirname);
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const BUSYTEX_DIR = path.join(DIST_DIR, 'busytex');
const WITH_EXTRA = process.argv.includes('--with-extra');

const EXTRA_BUSYTEX_BASE = 'https://github.com/busytex/busytex/releases/latest/download';
const EXTRA_PACKAGES = [
  'ubuntu-texlive-latex-recommended.js',
  'ubuntu-texlive-latex-recommended.data',
  'ubuntu-texlive-latex-extra.js',
  'ubuntu-texlive-latex-extra.data',
  'ubuntu-texlive-science.js',
  'ubuntu-texlive-science.data',
];

function downloadUrl(url, destPath) {
  return new Promise((resolve, reject) => {
    const get = (targetUrl, depth = 0) => {
      if (depth > 5) return reject(new Error(`Too many redirects for ${url}`));
      https.get(targetUrl, (res) => {
        if (res.statusCode === 301 || res.statusCode === 302) {
          res.resume();
          return get(res.headers.location, depth + 1);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} for ${targetUrl}`));
        }
        const total = parseInt(res.headers['content-length'] || '0', 10);
        let received = 0;
        const file = fs.createWriteStream(destPath);
        res.on('data', (chunk) => {
          received += chunk.length;
          if (total > 0) {
            const pct = ((received / total) * 100).toFixed(1);
            process.stdout.write(`\r  ${path.basename(destPath)}: ${pct}% (${(received / 1048576).toFixed(1)}/${(total / 1048576).toFixed(1)} MB)`);
          }
        });
        res.pipe(file);
        file.on('finish', () => {
          file.close();
          if (total > 0) process.stdout.write('\n');
          resolve();
        });
        file.on('error', (err) => {
          fs.unlink(destPath, () => {});
          reject(err);
        });
      }).on('error', reject);
    };
    get(url);
  });
}

function generateManifest() {
  if (!fs.existsSync(BUSYTEX_DIR)) {
    throw new Error(`Expected directory missing: ${BUSYTEX_DIR}`);
  }
  const files = fs.readdirSync(BUSYTEX_DIR).filter((f) => {
    const full = path.join(BUSYTEX_DIR, f);
    return fs.statSync(full).isFile() && f !== 'manifest.json';
  });

  const texlivePackages = files
    .filter((f) => /^texlive-.*\.js$/i.test(f) && files.includes(f.replace(/\.js$/, '.data')))
    .sort((a, b) => {
      if (a === 'texlive-basic.js') return -1;
      if (b === 'texlive-basic.js') return 1;
      return a.localeCompare(b);
    });

  const preloadPackages = texlivePackages.includes('texlive-basic.js')
    ? ['texlive-basic.js']
    : texlivePackages.slice(0, 1);
  const catalogPackages = texlivePackages.filter((p) => !preloadPackages.includes(p));

  const manifest = {
    version: Date.now(),
    generatedAt: new Date().toISOString(),
    preloadPackages,
    catalogPackages,
    dataPackages: preloadPackages,
    chunks: {},
    files: files.map((name) => ({
      name,
      size: fs.statSync(path.join(BUSYTEX_DIR, name)).size,
    })),
  };

  fs.writeFileSync(path.join(BUSYTEX_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`\n✓ Generated manifest.json (${files.length} files, preload: ${preloadPackages.length}, on-demand catalog: ${catalogPackages.length})`);
}

async function main() {
  console.log('=== Preparing BusyTeX WASM assets for Cloudflare R2 ===\n');
  await downloadAssets(DIST_DIR);

  if (WITH_EXTRA) {
    console.log('\nChecking optional extra TeX Live packages (tikz, forest, tcolorbox)...');
    for (const file of EXTRA_PACKAGES) {
      const target = path.join(BUSYTEX_DIR, file);
      if (fs.existsSync(target) && fs.statSync(target).size > 0) {
        console.log(`  ✓ Already present: ${file}`);
        continue;
      }
      try {
        await downloadUrl(`${EXTRA_BUSYTEX_BASE}/${file}`, target);
        console.log(`  ✓ Downloaded: ${file}`);
      } catch (err) {
        console.warn(`  ! Skipped optional ${file}: ${err.message}`);
      }
    }
  }

  generateManifest();
  console.log('\nNext step: upload latex-wasm-r2/dist/busytex to your Cloudflare R2 bucket.');
  console.log('See latex-wasm-r2/README.md for exact Wrangler / CLI commands.');
}

main().catch((err) => {
  console.error('Failed:', err);
  process.exit(1);
});
