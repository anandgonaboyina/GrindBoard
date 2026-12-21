import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const defaultKeyPath = path.join(os.homedir(), '.tauri', 'grindboard.key');
const keyPath = process.env.TAURI_SIGNING_PRIVATE_KEY_PATH || defaultKeyPath;

const env = { ...process.env };
if (!env.TAURI_SIGNING_PRIVATE_KEY) {
  if (!fs.existsSync(keyPath)) {
    console.error(`Missing Tauri signing private key at ${keyPath}. Run: npx tauri signer generate --ci -w "${keyPath}" -p ""`);
    process.exit(1);
  }
  env.TAURI_SIGNING_PRIVATE_KEY = fs.readFileSync(keyPath, 'utf8').trim();
}
if (env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD === undefined) {
  env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '';
}

const extraArgs = process.argv.slice(2);
const result = spawnSync('npx', ['tauri', 'build', ...extraArgs], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env,
});

if (result.error) {
  console.error('Failed to run tauri build:', result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 0);
