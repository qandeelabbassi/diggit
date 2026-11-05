// Copies the ONNX Runtime Web asyncify pair into public/ort/ so the extension never loads runtime code from a CDN.
//   node scripts/copy-ort.mjs
// Only ort-wasm-simd-threaded.asyncify.mjs + .wasm are needed for both the WASM and WebGPU execution providers
// (STACK.md measured). Resolved relative to @huggingface/transformers because pnpm's strict layout hides
// the transitive onnxruntime-web from the repo root. Never run by `pnpm install`.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import crypto from 'node:crypto';
import { ORT_SHA256 } from './verify-assets.mjs';

const FILES = ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'];
const ORT_WEB_VERSION = '1.31.0-dev.20260914-8d85527a0';

function fail(message) {
  console.error(`copy-ort FAILED: ${message}`);
  process.exit(1);
}

function pass(message) {
  console.log(`ok  ${message}`);
}

// package.json is not in transformers.js's 'exports' map, so locate it on disk and follow pnpm's symlink.
const linked = path.join(process.cwd(), 'node_modules', '@huggingface', 'transformers', 'package.json');
if (!fs.existsSync(linked)) fail('@huggingface/transformers is not installed. Run pnpm install first.');
const transformersPackage = fs.realpathSync(linked);
const ortPackageJson = path.join(path.dirname(transformersPackage), '..', '..', 'onnxruntime-web', 'package.json');
const ortPackage = JSON.parse(fs.readFileSync(ortPackageJson, 'utf8'));
if (ortPackage.version !== ORT_WEB_VERSION) {
  fail(`onnxruntime-web is ${ortPackage.version}, expected ${ORT_WEB_VERSION}. Update this script, assert-build and the lockfile together.`);
}
const distDir = path.join(path.dirname(ortPackageJson), 'dist');
const outDir = path.join(process.cwd(), 'public', 'ort');
fs.mkdirSync(outDir, { recursive: true });
for (const name of FILES) {
  const from = path.join(distDir, name);
  if (!fs.existsSync(from)) fail(`${from} does not exist`);
  const got = crypto.createHash('sha256').update(fs.readFileSync(from)).digest('hex');
  if (got !== ORT_SHA256[name]) fail(`${name} has sha256 ${got}, expected ${ORT_SHA256[name]} (update ORT_SHA256 in verify-assets.mjs with the ORT version)`);
  fs.copyFileSync(from, path.join(outDir, name));
  pass(`copied ${name} (${fs.statSync(from).size} bytes)`);
}
