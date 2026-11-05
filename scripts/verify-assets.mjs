// Fails fast, with an actionable message, when the gitignored runtime assets are missing (EMB-01). The build
// would otherwise succeed and the extension would fail at run time with "the on-device model didn't load".
//   node scripts/verify-assets.mjs
// Sizes are compared, not hashes (hashing ~70 MB on every build is wasteful); scripts/fetch-models.mjs verifies
// full sha256 / git blob ids when it copies the files in.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { pathToFileURL } from 'node:url';
import { MANIFEST, verifyFile } from './fetch-models.mjs';

const ROOT = process.cwd();
export const ORT_FILES = ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'];

/**
 * Pinned sha256 of the ORT asyncify pair for onnxruntime-web 1.31.0-dev.20260914-8d85527a0 (the version copy-ort.mjs
 * pins). The .mjs is code that runs in extension pages and the .wasm is compiled code, so their bytes are checked,
 * not just their size: by copy-ort.mjs when copying and by assert-build.mjs on the built package. Update with the
 * ORT version.
 */
export const ORT_SHA256 = {
  'ort-wasm-simd-threaded.asyncify.mjs': '0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611',
  'ort-wasm-simd-threaded.asyncify.wasm': '49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082',
};

/**
 * Full-hash check (WR-05) of the shipped runtime and model files under `root` (a `public/` or build-output
 * directory holding `ort/` and `models/<id>/`). Returns problems as strings; empty means every byte matches the pins.
 * Hashes about 100 MB, so it runs in verify:build, not in every build.
 */
export function hashProblems(root) {
  const problems = [];
  for (const name of ORT_FILES) {
    const bad = verifyFile(path.join(root, 'ort', name), { path: name, size: fs.existsSync(path.join(root, 'ort', name)) ? fs.statSync(path.join(root, 'ort', name)).size : 0, sha256: ORT_SHA256[name] });
    if (bad !== null) problems.push(`ort/${name}: ${bad}`);
  }
  const { id, files } = shippedModel();
  for (const entry of files) {
    const bad = verifyFile(path.join(root, 'models', id, entry.path), entry);
    if (bad !== null) problems.push(`models/${id}/${entry.path}: ${bad}`);
  }
  return problems;
}

/** The model key src/embed/config.ts ships (bge-small, user-approved in 03-10; this reads it, so nothing drifts). */
export function shippedModel() {
  const config = fs.readFileSync(path.join(ROOT, 'src', 'embed', 'config.ts'), 'utf8');
  const match = /export const SHIPPED_MODEL: ModelKey = '([^']+)'/.exec(config);
  if (!match) throw new Error('could not read SHIPPED_MODEL from src/embed/config.ts');
  const key = match[1];
  const model = MANIFEST[key];
  if (!model || key === 'reranker') throw new Error(`SHIPPED_MODEL "${key}" is not in the model manifest`);
  return { key, id: model.id, files: model.files };
}

/** Problems with the assets in public/, as a list of strings (empty when everything is in place). */
export function missingAssets() {
  const problems = [];
  for (const name of ORT_FILES) {
    if (!fs.existsSync(path.join(ROOT, 'public', 'ort', name))) problems.push(`public/ort/${name} is missing`);
  }
  const { id, files } = shippedModel();
  for (const entry of files) {
    const file = path.join(ROOT, 'public', 'models', id, entry.path);
    let size;
    try {
      size = fs.statSync(file).size;
    } catch {
      problems.push(`public/models/${id}/${entry.path} is missing`);
      continue;
    }
    if (size !== entry.size) problems.push(`public/models/${id}/${entry.path} has ${size} bytes, expected ${entry.size}`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { key } = shippedModel();
  const problems = missingAssets();
  if (problems.length > 0) {
    console.error('verify-assets FAILED:');
    for (const problem of problems) console.error(`  ${problem}`);
    console.error(`Run pnpm models:fetch --ship ${key} && pnpm ort:copy`);
    process.exit(1);
  }
  console.log(`ok  runtime assets present (public/ort, public/models/${MANIFEST[key].id})`);
}
