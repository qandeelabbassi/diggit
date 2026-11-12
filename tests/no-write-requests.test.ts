import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * SYNC-07: Diggit never writes to a platform. This is the mechanical proof: every file under src/ and
 * public/ is scanned for a request method other than GET, for `.send(` and for `sendBeacon`. The one
 * allowed hit is the continuation POST in src/sync/transport-youtube.ts (post-research decision: YouTube
 * may make exactly one read-only POST, to /youtubei/v1/browse). Anything else fails here, so a new write
 * path cannot land without changing this test on purpose.
 */

const ROOT = path.resolve(import.meta.dirname, '..');
const CODE = /\.(ts|tsx|js|mjs|cjs|html)$/;
/** Third-party runtime and model files fetched at setup (gitignored); not Diggit code. */
const VENDORED = [path.join('public', 'ort'), path.join('public', 'models')];

export interface Finding {
  file: string;
  kind: string;
  text: string;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const rel = path.relative(ROOT, full);
    if (VENDORED.some((vendor) => rel === vendor || rel.startsWith(vendor + path.sep))) continue;
    if (statSync(full).isDirectory()) walk(full, out);
    else if (CODE.test(entry)) out.push(full);
  }
  return out;
}

/** Every non-GET method, `.send(` and `sendBeacon` in one source text. */
export function scan(file: string, text: string): Finding[] {
  const findings: Finding[] = [];
  for (const match of text.matchAll(/\bmethod\s*:\s*(['"`])([A-Za-z]+)\1/g)) {
    if (match[2] !== 'GET') findings.push({ file, kind: `method ${match[2]}`, text: match[0] });
  }
  // A method that is not a string literal cannot be proven to be GET.
  for (const match of text.matchAll(/\bmethod\s*:\s*(?!['"`])[^\s,}][^,}\n]*/g)) {
    findings.push({ file, kind: 'dynamic method', text: match[0] });
  }
  for (const match of text.matchAll(/\.method\s*=(?!=)/g)) findings.push({ file, kind: 'assigned method', text: match[0] });
  for (const match of text.matchAll(/\.send\s*\(/g)) findings.push({ file, kind: '.send(', text: match[0] });
  for (const match of text.matchAll(/sendBeacon/g)) findings.push({ file, kind: 'sendBeacon', text: match[0] });
  return findings;
}

const files = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'public'))];
const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join('/');

describe('scan (the scanner itself)', () => {
  it('flags every way of writing', () => {
    const bad = `
      fetch(u, { method: 'POST' });
      fetch(u, { method: "delete" });
      fetch(u, { method: verb });
      req.method = 'PUT';
      xhr.send(body);
      navigator.sendBeacon(u, b);
    `;
    const kinds = scan('x.ts', bad).map((f) => f.kind);
    expect(kinds).toEqual(expect.arrayContaining(['method POST', 'method delete', 'dynamic method', 'assigned method', '.send(', 'sendBeacon']));
  });

  it('leaves GET alone', () => {
    expect(scan('x.ts', "fetch(u, { method: 'GET', credentials: 'include' });")).toEqual([]);
  });
});

describe('SYNC-07: no write request anywhere in the extension', () => {
  it('scans real files (the scan is not vacuous)', () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files.map(rel)).toContain('src/sync/transport-fetch.ts');
    expect(files.map(rel)).toContain('src/sync/transport-youtube.ts');
    expect(files.map(rel)).toContain('public/capture/x-hook.js');
  });

  it('finds exactly one non-GET request: the browse POST in transport-youtube.ts', () => {
    const findings = files.flatMap((file) => scan(rel(file), readFileSync(file, 'utf8')));
    expect(findings.map((f) => `${f.file}: ${f.kind}`)).toEqual(['src/sync/transport-youtube.ts: method POST']);
  });

  it('keeps that POST on the browse endpoint with a body of only context and continuation', () => {
    const text = readFileSync(path.join(ROOT, 'src', 'sync', 'transport-youtube.ts'), 'utf8');
    expect(text.match(/\/youtubei\/v1\/browse/g)?.length).toBeGreaterThanOrEqual(2);
    expect(text).toMatch(/JSON\.stringify\(\{\s*context\s*,\s*continuation\s*\}\)/);
  });
});
