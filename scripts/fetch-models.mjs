// Model files for on-device embedding (EMB-01, QUAL-02). Build-time only, never run by `pnpm install`.
//   node scripts/fetch-models.mjs                       download + verify every candidate and the re-ranker into eval/models/
//   node scripts/fetch-models.mjs --only <key>          download + verify one manifest model into eval/models/ (CI uses it for the shipped model)
//   node scripts/fetch-models.mjs --ship <key> [--with-reranker]
//                                                       COPY ONLY from eval/models into public/models/ (never downloads)
// Every file is pinned to a repository revision sha and verified by the full sha256 of its bytes (LFS oid)
// or, for small non-LFS files, by its git blob id. A size match alone is never accepted (T-03-05).
// The manifest below must agree with src/embed/config.ts; tests/embed-config.test.ts asserts it.
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { pathToFileURL } from 'node:url';

/** @typedef {{ path: string, size: number, sha256?: string, gitBlob?: string }} ManifestFile */

const config = (p, size, gitBlob) => ({ path: p, size, gitBlob });
const lfs = (p, size, sha256) => ({ path: p, size, sha256 });

/** @type {Record<string, { id: string, revision: string, files: ManifestFile[] }>} */
export const MANIFEST = {
  'leaf-ir': {
    id: 'onnx-community/mdbr-leaf-ir-ONNX',
    revision: 'c3b74d66ba58329ddf06bfa8f807c4076702f2e9',
    files: [
      lfs('onnx/model_quantized.onnx', 220597, '8c08cb4ecc00bad721b117a85738c537ceb9b85b3eedc52d9c6906fddaa55718'),
      lfs('onnx/model_quantized.onnx_data', 22954752, 'e77ea96a124230e23e5bac8e26c3ffe5410154973d8635673fa0220b06c13f8b'),
      lfs('onnx/model_fp16.onnx', 100962, 'fc5500b7995c736f56b12329d38f8efc376a35532cdf359a07f5e5e3b1c1210a'),
      lfs('onnx/model_fp16.onnx_data', 45679104, 'e90acb605423040c7cf94d085a6bd9747af654e44081979a33e9fd3e57e67a9d'),
      config('tokenizer.json', 533808, 'b3d7c5709c06ce20b82f8f240b3b2c5545f449cb'),
      config('tokenizer_config.json', 1463, '99b96f0727e44fef7241b392cc75014313205609'),
      config('config.json', 828, 'cc00596d79d80290c72fdd286c2411a973a03962'),
    ],
  },
  'bge-small': {
    id: 'Xenova/bge-small-en-v1.5',
    revision: 'ea104dacec62c0de699686887e3f920caeb4f3e3',
    files: [
      lfs('onnx/model_quantized.onnx', 34014426, '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4'),
      lfs('onnx/model_fp16.onnx', 66749212, '4d76223b73a3fd708f009a93a830a6ed5e536b07c77d3c812ba7b35a4988d767'),
      config('tokenizer.json', 711396, '688882a79f44442ddc1f60d70334a7ff5df0fb47'),
      config('tokenizer_config.json', 366, '37fca74771bc76a8e01178ce3a6055a0995f8093'),
      config('config.json', 683, '0c4d86248983ce46dfc09a9091b6f56bb0224550'),
    ],
  },
  granite: {
    id: 'onnx-community/granite-embedding-small-english-r2-ONNX',
    revision: '1dc7835ba0cb9c76a3618d0bf0c427c97671b3c8',
    files: [
      lfs('onnx/model_quantized.onnx', 598902, 'a3fad524afc3f060216a8ddbb1ac89c9b6498fba8995b5718bde879076a2e9ba'),
      lfs('onnx/model_quantized.onnx_data', 51885568, '1f4cf47e4adec7f7ae09db03d071ba8667e07f9a4203142c7efa8d37fe453597'),
      lfs('onnx/model_fp16.onnx', 200792, 'ee200de55cb2f94e858aabca54be7697a9c0805a14c858ee26ad0922b05f57d7'),
      lfs('onnx/model_fp16.onnx_data', 97402880, '28d16e29cd623f25cc6fa0968700c5bc31036466091a5fa06d1353c1777f050e'),
      config('tokenizer.json', 2128614, '695dc19b96be8e5b3d7d7d75665ba7ead2f3a17a'),
      config('tokenizer_config.json', 20839, '0e0ec60fe3d43c52b03038e3bd1f113e96be5b0a'),
      config('config.json', 1526, '1390978c2ea69f1a36aa9e4fd65787ebd779b641'),
    ],
  },
  reranker: {
    id: 'Xenova/ms-marco-MiniLM-L-6-v2',
    revision: 'a09144355adeed5f58c8ed011d209bf8ee5a1fec',
    files: [
      lfs('onnx/model_quantized.onnx', 23143499, 'e9d8ebf845c413e981c175bfe49a3bfa9b3dcce2a3ba54875ee5df5a58639fbe'),
      lfs('onnx/model_fp16.onnx', 45609313, 'a8b79f5c22bc717c0082cb30424365f59d6689b86cfa0c4b293832acf158c66f'),
      config('tokenizer.json', 711396, '688882a79f44442ddc1f60d70334a7ff5df0fb47'),
      config('tokenizer_config.json', 1242, '75305659f7795d4549f0e23688b52fa20a32f925'),
      config('config.json', 824, 'e94e433dc05771d74530b4a5fdaf8f398da30cab'),
    ],
  },
};

function fail(message) {
  console.error(`fetch-models FAILED: ${message}`);
  process.exit(1);
}

function pass(message) {
  console.log(`ok  ${message}`);
}

const ROOT = process.cwd();
const EVAL_DIR = path.join(ROOT, 'eval', 'models');
const SHIP_DIR = path.join(ROOT, 'public', 'models');

/** Verify a file on disk against its manifest entry. Returns null when it matches, else the reason. */
export function verifyFile(file, entry) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return 'missing';
  }
  if (stat.size !== entry.size) return `size ${stat.size} != ${entry.size}`;
  const bytes = fs.readFileSync(file);
  if (entry.sha256) {
    const got = crypto.createHash('sha256').update(bytes).digest('hex');
    return got === entry.sha256 ? null : `sha256 ${got} != ${entry.sha256}`;
  }
  const blob = crypto
    .createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
  return blob === entry.gitBlob ? null : `git blob ${blob} != ${entry.gitBlob}`;
}

async function download(model, entry) {
  const dest = path.join(EVAL_DIR, model.id, entry.path);
  const problem = verifyFile(dest, entry);
  if (problem === null) {
    pass(`${model.id}/${entry.path} already verified`);
    return;
  }
  const url = `https://huggingface.co/${model.id}/resolve/${model.revision}/${entry.path}`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const response = await globalThis.fetch(url,{ redirect: 'follow' });
  if (!response.ok || !response.body) fail(`${url} returned HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(part, bytes);
  const bad = verifyFile(part, entry);
  if (bad !== null) {
    fs.rmSync(part, { force: true });
    fail(`${model.id}/${entry.path}: ${bad} (refusing the download)`);
  }
  fs.renameSync(part, dest);
  pass(`${model.id}/${entry.path} downloaded and verified (${entry.size} bytes)`);
}

function ship(key, withReranker) {
  const wanted = key === 'reranker' ? [] : [key];
  if (!MANIFEST[key] || key === 'reranker') fail(`--ship needs one of: ${Object.keys(MANIFEST).filter((k) => k !== 'reranker').join(', ')}`);
  if (withReranker) wanted.push('reranker');
  const keep = new Set(wanted.map((k) => MANIFEST[k].id));
  // Remove every other model directory so only the winner (and optionally the re-ranker) ships.
  if (fs.existsSync(SHIP_DIR)) {
    // Only directories are model orgs/names: a stray file (.DS_Store) must not abort the ship step.
    for (const org of fs.readdirSync(SHIP_DIR, { withFileTypes: true })) {
      if (!org.isDirectory()) continue;
      for (const name of fs.readdirSync(path.join(SHIP_DIR, org.name), { withFileTypes: true })) {
        if (!name.isDirectory()) continue;
        if (!keep.has(`${org.name}/${name.name}`)) fs.rmSync(path.join(SHIP_DIR, org.name, name.name), { recursive: true, force: true });
      }
    }
  }
  for (const k of wanted) {
    const model = MANIFEST[k];
    for (const entry of model.files) {
      const from = path.join(EVAL_DIR, model.id, entry.path);
      const bad = verifyFile(from, entry);
      if (bad === 'missing') fail(`eval/models is missing ${model.id}/${entry.path}: run pnpm models:fetch after approval`);
      if (bad !== null) fail(`eval/models/${model.id}/${entry.path}: ${bad}`);
      const to = path.join(SHIP_DIR, model.id, entry.path);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      pass(`shipped ${model.id}/${entry.path}`);
    }
  }
}

/**
 * Pure selection of the manifest keys to download: every key, or only the one named by `--only <key>`.
 * Throws (never exits, never touches the network or disk) on a missing or unknown key.
 */
export function selectModelKeys(args, manifest = MANIFEST) {
  const keys = Object.keys(manifest);
  const at = args.indexOf('--only');
  if (at === -1) return keys;
  const value = args[at + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`--only needs a model key (missing); valid keys: ${keys.join(', ')}`);
  }
  if (!keys.includes(value)) {
    throw new Error(`--only got unknown model key "${value}"; valid keys: ${keys.join(', ')}`);
  }
  return [value];
}

async function main() {
  const args = process.argv.slice(2);
  const shipAt = args.indexOf('--ship');
  if (shipAt !== -1) {
    ship(args[shipAt + 1] ?? '', args.includes('--with-reranker'));
    return;
  }
  let keys;
  try {
    keys = selectModelKeys(args);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  for (const key of keys) {
    const model = MANIFEST[key];
    for (const entry of model.files) await download(model, entry);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
}
