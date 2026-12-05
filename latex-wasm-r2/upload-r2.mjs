#!/usr/bin/env node
/**
 * Uploads all files from ./latex-wasm-r2/dist/busytex to a Cloudflare R2 bucket using Wrangler CLI.
 *
 * Prerequisites:
 *   npm i -g wrangler   (or npx wrangler login)
 *   R2_BUCKET=your-bucket-name node latex-wasm-r2/upload-r2.mjs
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BUSYTEX_DIR = path.resolve(__dirname, 'dist', 'busytex');
const BUCKET = process.env.R2_BUCKET || process.argv[2];
const PREFIX = (process.env.R2_PREFIX || 'busytex').replace(/^\/+|\/+$/g, '');

if (!BUCKET) {
  console.error('Usage: R2_BUCKET=<bucket-name> node latex-wasm-r2/upload-r2.mjs');
  console.error('   or: node latex-wasm-r2/upload-r2.mjs <bucket-name>');
  process.exit(1);
}

if (!fs.existsSync(BUSYTEX_DIR)) {
  console.error('Assets not found. Run: node latex-wasm-r2/download-assets.mjs');
  process.exit(1);
}

function getContentType(filename) {
  if (filename.endsWith('.wasm')) return 'application/wasm';
  if (filename.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filename.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

const files = fs.readdirSync(BUSYTEX_DIR).filter((f) => fs.statSync(path.join(BUSYTEX_DIR, f)).isFile());
console.log(`Uploading ${files.length} files to r2://${BUCKET}/${PREFIX}/ ...\n`);

for (const file of files) {
  const localPath = path.join(BUSYTEX_DIR, file);
  const remoteKey = `${BUCKET}/${PREFIX}/${file}`;
  const contentType = getContentType(file);
  const cacheControl = file === 'manifest.json'
    ? 'public, max-age=300'
    : 'public, max-age=31536000, immutable';

  console.log(`-> Uploading ${file} (${contentType})`);
  execFileSync(
    'npx',
    [
      'wrangler',
      'r2',
      'object',
      'put',
      remoteKey,
      '--file',
      localPath,
      '--content-type',
      contentType,
      '--cache-control',
      cacheControl,
      '--remote',
    ],
    { stdio: 'inherit', shell: process.platform === 'win32' }
  );
}

console.log('\n✓ Upload complete!');
console.log(`Set NEXT_PUBLIC_LATEX_WASM_URL=https://<your-r2-public-domain>/${PREFIX} in .env and Vercel.`);
