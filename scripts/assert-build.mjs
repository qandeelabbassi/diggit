// Production build assertions (SET-04, T-01-15..17). Run after `wxt build`; exits 1 on the first failure.
//   node scripts/assert-build.mjs [outputDir]
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { MANIFEST } from './fetch-models.mjs';
import { ORT_FILES, hashProblems, shippedModel } from './verify-assets.mjs';

const OUT = path.resolve(process.argv[2] ?? '.output/chrome-mv3');
const EXPECTED_CSP = "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; connect-src 'self' https://www.reddit.com";
const MAX_PACKAGE_BYTES = 150 * 1000 * 1000;

function fail(message) {
  console.error(`assert-build FAILED: ${message}`);
  process.exit(1);
}

function pass(message) {
  console.log(`ok  ${message}`);
}

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

const rel = (file) => path.relative(OUT, file);
const read = (file) => fs.readFileSync(file, 'utf8');

if (!fs.existsSync(OUT)) fail(`${OUT} does not exist. Run \`wxt build\` first.`);
const files = walk(OUT);
const names = files.map(rel);

// 1. Test-only surfaces are not in the package.
if (names.includes('kitchen-sink.html')) fail('kitchen-sink.html is in the production build');
if (names.some((n) => n.includes('kitchen-sink'))) fail('a kitchen-sink file is in the production build');
pass('no kitchen sink');

// 1b. The dev-only eval helper (D-01, D-02, T-03-16) exports the user's whole library: it never ships.
if (names.includes('eval-helper.html')) fail('eval-helper.html is in the production build');
if (names.some((n) => n.includes('eval-helper'))) fail('an eval-helper file is in the production build');
pass('no eval helper');

// 2. Required files.
for (const required of [
  'app.html',
  'offscreen.html',
  'palette.html',
  'palette-popup.html',
  'theme-init.js',
  'theme-init-palette.js',
  'palette-host.js',
  'icon/128.png',
  'manifest.json',
  'background.js',
]) {
  if (!names.includes(required)) fail(`${required} is missing from the production build`);
}
const workers = names.filter((n) => /^assets\/search\.worker-.*\.js$/.test(n));
if (workers.length !== 1) fail(`expected exactly one assets/search.worker-*.js, found ${workers.length}`);
const embedWorkers = names.filter((n) => /^assets\/embed\.worker-.*\.js$/.test(n));
if (embedWorkers.length !== 1) fail(`expected exactly one assets/embed.worker-*.js, found ${embedWorkers.length}`);
pass('app.html, offscreen.html, palette.html, palette-popup.html, theme-init.js, theme-init-palette.js, palette-host.js, icon/128.png, the search worker and the embed worker are present');

// 2b. Capture hooks (T-04-10): the page hooks that sync registers on a platform's site only OBSERVE. They must
// ship, and none may start a request of its own (no `.send(`, no `new XMLHttpRequest`) or point at an
// extension URL. They are plain files, registered at runtime with scripting.registerContentScripts, so no
// manifest key names them (checked in section 3).
if (!names.includes('capture/x-hook.js')) fail('capture/x-hook.js is missing from the production build');
if (!names.includes('capture/linkedin-hook.js')) fail('capture/linkedin-hook.js is missing from the production build');
const hookFiles = names.filter((n) => /^capture\/[^/]+-hook\.js$/.test(n));
for (const name of hookFiles) {
  const text = read(path.join(OUT, name));
  for (const { label, pattern } of [
    { label: '.send(', pattern: /\.send\s*\(/ },
    { label: 'new XMLHttpRequest', pattern: /new\s+(?:window\.)?XMLHttpRequest/ },
    { label: 'chrome-extension://', pattern: /chrome-extension:\/\// },
  ]) {
    if (pattern.test(text)) fail(`${name} contains ${label}`);
  }
}
pass(`capture hooks present (${hookFiles.join(', ')}) and none starts a request of its own`);

// 3. Manifest: least privilege (T-02-05). Reddit is requested only as an optional host permission;
// nothing reaches a page, and no broad grant or cookies permission exists. `scripting` is allowed
// for the tab-fetch fallback (it only works on a tab the user already has open and the optional
// reddit.com grant covers).
const manifest = JSON.parse(read(path.join(OUT, 'manifest.json')));
const permissions = [...(manifest.permissions ?? [])].sort().join(',');
if (permissions !== 'activeTab,alarms,offscreen,scripting,storage,unlimitedStorage') fail(`manifest permissions are "${permissions}"`);
if ('host_permissions' in manifest) fail('manifest has "host_permissions" (production must hold no install-time host access)');
// X's only host is x.com (user decision 2026-11-12): no host pattern anywhere in the manifest may name the
// old domain. Checked per field so the message names the offending pattern (T-04-26).
const OLD_X_DOMAIN = 'twitter' + '.com';
const hostPatterns = [
  ...(manifest.host_permissions ?? []),
  ...(manifest.optional_host_permissions ?? []),
  ...(manifest.content_scripts ?? []).flatMap((script) => script.matches ?? []),
  ...(manifest.web_accessible_resources ?? []).flatMap((entry) => entry.matches ?? []),
];
for (const pattern of hostPatterns) {
  if (String(pattern).includes(OLD_X_DOMAIN)) fail(`manifest host pattern "${pattern}" names ${OLD_X_DOMAIN}; x.com is X's only host`);
}
const optionalHosts = JSON.stringify(manifest.optional_host_permissions ?? null);
const EXPECTED_OPTIONAL_HOSTS = [
  'https://www.reddit.com/*',
  'https://www.youtube.com/*',
  'https://x.com/*',
  'https://www.linkedin.com/*',
];
if (optionalHosts !== JSON.stringify(EXPECTED_OPTIONAL_HOSTS)) {
  fail(`optional_host_permissions are ${optionalHosts}, expected ${JSON.stringify(EXPECTED_OPTIONAL_HOSTS)}`);
}
for (const key of ['content_scripts', 'externally_connectable']) {
  if (key in manifest) fail(`manifest has "${key}"`);
}
// The palette (Phase 6): one dynamic-URL web resource on http(s) pages (the dynamic URL stops a page framing the palette
// by the known extension id), one shortcut, a minimum Chrome that has action.openPopup, and no default popup (a toolbar
// click still opens the full page; the popup only appears through the no-overlay fallback).
const EXPECTED_WAR = [{ resources: ['palette.html'], matches: ['http://*/*', 'https://*/*'], use_dynamic_url: true }];
const war = JSON.stringify(manifest.web_accessible_resources ?? null);
if (war !== JSON.stringify(EXPECTED_WAR)) fail(`web_accessible_resources are ${war}, expected ${JSON.stringify(EXPECTED_WAR)}`);
const EXPECTED_COMMANDS = {
  'open-palette': {
    suggested_key: { default: 'Ctrl+Shift+K', mac: 'Command+Shift+K' },
    description: 'Search your saved items from any page',
  },
};
const commands = JSON.stringify(manifest.commands ?? null);
if (commands !== JSON.stringify(EXPECTED_COMMANDS)) fail(`commands are ${commands}, expected ${JSON.stringify(EXPECTED_COMMANDS)}`);
if (manifest.minimum_chrome_version !== '127') fail(`minimum_chrome_version is ${manifest.minimum_chrome_version}, expected 127`);
if (manifest.action && 'default_popup' in manifest.action) fail('manifest action has "default_popup" (the toolbar must keep opening the full page)');
const manifestText = JSON.stringify(manifest);
for (const forbidden of ['"cookies"', '"tabs"', '"webRequest"', '<all_urls>', 'localhost', '127.0.0.1']) {
  if (manifestText.includes(forbidden)) fail(`manifest contains ${forbidden}`);
}
pass('manifest permissions are activeTab, alarms, offscreen, scripting, storage, unlimitedStorage; the open-palette command, one dynamic-URL web resource, minimum Chrome 127 and no default_popup; reddit.com, youtube.com, x.com and linkedin.com only as optional hosts (no twitter.com anywhere); no host_permissions, cookies or <all_urls>');

// 3b. CSP: wasm compilation allowed, no remote script source (T-03-06). Exact string, so a loosened policy fails.
const csp = JSON.stringify(manifest.content_security_policy ?? null);
if (csp !== JSON.stringify({ extension_pages: EXPECTED_CSP })) fail(`content_security_policy is ${csp}, expected extension_pages "${EXPECTED_CSP}"`);
pass(`content security policy is exactly ${EXPECTED_CSP}`);

// 3c. The on-device runtime and model are bundled, once (EMB-01). ORT's asyncify pair is the only runtime copy:
// a second .wasm means the bundler duplicated it (research Pitfall 3) and the package silently grew by 27 MB.
for (const name of ORT_FILES) {
  if (!names.includes(`ort/${name}`)) fail(`ort/${name} is missing from the build`);
}
const wasmFiles = names.filter((n) => n.endsWith('.wasm'));
if (wasmFiles.length !== 1) fail(`expected exactly one .wasm file, found ${wasmFiles.length}: ${wasmFiles.join(', ')}`);
pass(`ORT asyncify pair present; exactly one .wasm (${wasmFiles[0]})`);

const shipped = shippedModel();
const modelFiles = names.filter((n) => n.startsWith('models/'));
const allowed = new Set(shipped.files.map((f) => `models/${shipped.id}/${f.path}`));
for (const name of modelFiles) {
  if (!allowed.has(name)) fail(`${name} is in models/ but is not an allow-listed file of the shipped model ${shipped.id}`);
}
for (const name of allowed) {
  if (!modelFiles.includes(name)) fail(`${name} (shipped model file) is missing from the build`);
}
pass(`models/ holds only the shipped model ${shipped.id} (${allowed.size} allow-listed files)`);

// 3c-bis. Byte-level integrity (WR-05): the ORT asyncify .mjs/.wasm and every shipped model file in the BUILD must
// match the pinned sha256 / git blob ids. A size-only match would let a stale or tampered copy of the same length ship.
const hashFailures = hashProblems(OUT);
if (hashFailures.length > 0) fail(`shipped runtime/model files differ from the pinned hashes: ${hashFailures.join('; ')}`);
pass('ORT asyncify pair and shipped model files match their pinned hashes');

// 3d. No re-ranker ships (QUAL-04, D-12): the user decided against it (03-EVAL.md `## Decision`), so neither its model
// files nor its code may be in the package. The slot itself (a no-op) is plain engine code and stays.
const rerankerId = MANIFEST.reranker.id;
if (modelFiles.some((n) => n.startsWith(`models/${rerankerId}/`))) fail(`re-ranker model files (${rerankerId}) are in the build`);
for (const file of files.filter((f) => f.endsWith('.js'))) {
  const text = read(file);
  for (const needle of ['ms-marco', 'debug.rerank', 'rerankTrial', 'CrossEncoder']) {
    if (text.includes(needle)) fail(`${rel(file)} contains the re-ranker string "${needle}"`);
  }
}
pass('no re-ranker model files and no cross-encoder code in the package (the no-op slot stays)');

const totalBytes = files.reduce((sum, f) => sum + fs.statSync(f).size, 0);
const totalMb = (totalBytes / 1e6).toFixed(1);
if (totalBytes > MAX_PACKAGE_BYTES) fail(`output is ${totalMb} MB, over the ${MAX_PACKAGE_BYTES / 1e6} MB budget`);
pass(`total output ${totalMb} MB (budget ${MAX_PACKAGE_BYTES / 1e6} MB)`);

// 4. No test hooks in any built JS.
const jsFiles = files.filter((f) => f.endsWith('.js'));
const background = read(path.join(OUT, 'background.js'));
if (background.includes('diggitTestHooks')) fail('background.js contains diggitTestHooks');
const HOOK_STRINGS = ['diggitTestHooks', 'diggitPageHooks', 'denyPermission', '?e2e=', 'hold-first-read', 'Injected search failure', 'Injected seed failure', 'embed.debug', 'debug.loseDevice', 'diggitEvalHooks', 'holdSemantic', 'seedVectors', 'debug.canary', 'captureOpen', 'captureState'];
for (const file of jsFiles) {
  const text = read(file);
  for (const needle of HOOK_STRINGS) {
    if (text.includes(needle)) fail(`${rel(file)} contains the test hook string "${needle}"`);
  }
}
const offscreenChunks = jsFiles.filter((f) => /(^|\/)offscreen[^/]*\.js$/.test(rel(f)));
if (offscreenChunks.length === 0) fail('no offscreen chunk found');
for (const file of offscreenChunks) {
  if (read(file).includes('search.debug')) fail(`${rel(file)} registers the search.debug message`);
}
pass('no test hooks, no ?e2e= flag and no debug message in any built script');

// 4a. Diggit never forges X's client signals (T-04-15): the transaction-id header name is never set, read or
// replayed, and no GraphQL query id is hard-coded (the page's own id is only ever matched by shape). The needle
// is built by concatenation so this script stays free of the literal.
const TRANSACTION_HEADER = 'x-client-' + 'transaction-id';
const QUERY_ID_PATH = /\/graphql\/[A-Za-z0-9_-]+\/Bookmarks/;
for (const file of jsFiles) {
  const text = read(file);
  if (text.toLowerCase().includes(TRANSACTION_HEADER)) fail(`${rel(file)} names the X transaction-id header`);
  if (QUERY_ID_PATH.test(text)) fail(`${rel(file)} hard-codes a GraphQL query id before /Bookmarks`);
}
pass('no X transaction-id header and no hard-coded GraphQL query id in any built script');

// 4b. The embed worker is exempt from the network-call scan below: the bundled transformers.js legitimately
// contains fetch(, XMLHttpRequest and its default huggingface.co / jsDelivr URLs as dead defaults, so a text scan
// of that vendor chunk cannot tell a live call from a default (and the app code is bundled into the same file).
// What replaces the scan: (1) the CSP check in 3b pins `connect-src 'self' https://www.reddit.com`, so the browser
// itself refuses any request from this Worker to another origin, including ORT's own loads that bypass the JS
// guard; (2) the origin guard from src/embed/env.ts must be in the chunk; (3) allowRemoteModels / wasmPaths are
// unit-tested; (4) the offline e2e.
for (const worker of embedWorkers) {
  if (!read(path.join(OUT, worker)).includes('Blocked non-local fetch')) fail(`${worker} does not contain the "Blocked non-local fetch" origin guard`);
}
pass('embed worker contains the non-local fetch guard');

// 5. No network calls in the search worker or the offscreen document. MiniSearch has its own
// `SearchableMap.fetch` method: a call `.fetch(` and its definition `fetch(a,b){` do not count,
// a bare global `fetch(` call and `globalThis|self|window.fetch` do.
const NETWORK = [
  { name: 'global fetch(', pattern: /(^|[^.\w$])fetch\((?![^()]*\)\s*\{)/ },
  { name: 'globalThis.fetch', pattern: /\b(?:globalThis|self|window)\.fetch\b/ },
  { name: 'XMLHttpRequest', pattern: /XMLHttpRequest/ },
  { name: 'WebSocket(', pattern: /WebSocket\(/ },
  { name: 'sendBeacon', pattern: /sendBeacon/ },
];
const paletteHost = path.join(OUT, 'palette-host.js');
for (const file of [...workers.map((w) => path.join(OUT, w)), ...offscreenChunks, paletteHost]) {
  const text = read(file);
  for (const { name, pattern } of NETWORK) {
    if (pattern.test(text)) fail(`${rel(file)} contains ${name}`);
  }
}
pass('search worker, offscreen chunk and palette-host.js contain no network calls');
// The palette host script runs on the visitor's page: it must have no channel to that page (no window message API).
const WINDOW_MESSAGE_API = 'post' + 'Message';
if (read(paletteHost).includes(WINDOW_MESSAGE_API)) fail(`palette-host.js uses ${WINDOW_MESSAGE_API}`);
pass('palette-host.js has no window message channel to the host page');

// 6. No remote URLs in built HTML or CSS.
const REMOTE = [
  { name: 'src= / href= URL', pattern: /\b(?:src|href)\s*=\s*["']?https?:\/\//i },
  { name: 'url() URL', pattern: /url\(\s*["']?https?:\/\//i },
  { name: '@import URL', pattern: /@import\s+(?:url\(\s*)?["']?https?:\/\//i },
];
for (const file of files.filter((f) => /\.(html|css)$/.test(f))) {
  const text = read(file);
  for (const { name, pattern } of REMOTE) {
    if (pattern.test(text)) fail(`${rel(file)} references a remote ${name}`);
  }
}
pass('no remote URLs in built HTML or CSS');

// 7. One bundled font.
const fonts = names.filter((n) => n.endsWith('.woff2'));
if (fonts.length !== 1) fail(`expected exactly one .woff2 file, found ${fonts.length}: ${fonts.join(', ')}`);
pass(`exactly one font file (${fonts[0]})`);

console.log('assert-build passed');
