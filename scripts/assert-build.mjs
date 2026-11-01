// Production build assertions (SET-04, T-01-15..17). Run after `wxt build`; exits 1 on the first failure.
//   node scripts/assert-build.mjs [outputDir]
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';

const OUT = path.resolve(process.argv[2] ?? '.output/chrome-mv3');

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

// 2. Required files.
for (const required of ['app.html', 'offscreen.html', 'theme-init.js', 'icon/128.png', 'manifest.json', 'background.js']) {
  if (!names.includes(required)) fail(`${required} is missing from the production build`);
}
const workers = names.filter((n) => /^assets\/search\.worker-.*\.js$/.test(n));
if (workers.length !== 1) fail(`expected exactly one assets/search.worker-*.js, found ${workers.length}`);
pass('app.html, offscreen.html, theme-init.js, icon/128.png and the search worker are present');

// 3. Manifest: least privilege (T-02-05). Reddit is requested only as an optional host permission;
// nothing reaches a page, and no broad grant or cookies permission exists. `scripting` is allowed
// for the tab-fetch fallback (it only works on a tab the user already has open and the optional
// reddit.com grant covers).
const manifest = JSON.parse(read(path.join(OUT, 'manifest.json')));
const permissions = [...(manifest.permissions ?? [])].sort().join(',');
if (permissions !== 'alarms,offscreen,scripting,storage,unlimitedStorage') fail(`manifest permissions are "${permissions}"`);
if ('host_permissions' in manifest) fail('manifest has "host_permissions" (production must hold no install-time host access)');
const optionalHosts = JSON.stringify(manifest.optional_host_permissions ?? null);
if (optionalHosts !== JSON.stringify(['https://www.reddit.com/*'])) {
  fail(`optional_host_permissions are ${optionalHosts}, expected ["https://www.reddit.com/*"]`);
}
for (const key of ['content_scripts', 'externally_connectable', 'web_accessible_resources']) {
  if (key in manifest) fail(`manifest has "${key}"`);
}
const manifestText = JSON.stringify(manifest);
for (const forbidden of ['"cookies"', '"tabs"', '"webRequest"', '<all_urls>', 'localhost', '127.0.0.1']) {
  if (manifestText.includes(forbidden)) fail(`manifest contains ${forbidden}`);
}
pass('manifest permissions are alarms, offscreen, scripting, storage, unlimitedStorage; reddit.com only as an optional host; no host_permissions, cookies or <all_urls>');

// 4. No test hooks in any built JS.
const jsFiles = files.filter((f) => f.endsWith('.js'));
const background = read(path.join(OUT, 'background.js'));
if (background.includes('diggitTestHooks')) fail('background.js contains diggitTestHooks');
const HOOK_STRINGS = ['diggitTestHooks', 'diggitPageHooks', 'denyPermission', '?e2e=', 'hold-first-read', 'Injected search failure', 'Injected seed failure'];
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
for (const file of [...workers.map((w) => path.join(OUT, w)), ...offscreenChunks]) {
  const text = read(file);
  for (const { name, pattern } of NETWORK) {
    if (pattern.test(text)) fail(`${rel(file)} contains ${name}`);
  }
}
pass('search worker and offscreen chunk contain no network calls');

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
