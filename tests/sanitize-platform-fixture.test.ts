import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import type { CapturedResponse, CaptureSession } from '@/connectors/types';
import { createLinkedInConnector } from '@/connectors/linkedin';
import { createXConnector } from '@/connectors/x';
import { createYouTubeConnector, type YouTubeTransport } from '@/connectors/youtube';
import { sanitize, sanitizeFile } from '../scripts/sanitize-fixture.mjs';

function fixtureText(platform: string, name: string): string {
  return readFileSync(new URL(`./fixtures/${platform}/${name}`, import.meta.url), 'utf8');
}

/** Replaces the synthetic values in a committed fixture with planted personal markers, as a live recording would hold. */
function plant(text: string, pairs: [string, string][]): string {
  let out = text;
  for (const [from, to] of pairs) {
    expect(out, `fixture holds ${from}`).toContain(from);
    out = out.split(from).join(to);
  }
  return out;
}

const SIGNAL = new AbortController().signal;
const NOW = Date.UTC(2026, 10, 13);

function fakeSession(text: string, url: string): CaptureSession {
  const response: CapturedResponse = { seq: 1, url, status: 200, text };
  return {
    open: async () => ({ epoch: 1, account: null }),
    next: async (afterSeq) => (afterSeq === 0 ? { response } : { drained: true }),
  };
}

describe('youtube', () => {
  const MARKERS = ['PlantedVideoTitleAlpha', 'PlantedChannelNameBeta', 'UCplantedchannelid0000001', 'PLANTEDVID01', 'PlantedTokenGamma'];
  const raw = JSON.parse(
    plant(fixtureText('youtube', 'wl-first.json'), [
      ['Synthetic Viewer', 'PlantedChannelNameBeta'],
      ['UCsyn0000000000000000001', 'UCplantedchannelid0000001'],
      ['SynWL000001', 'PLANTEDVID01'],
      ['WL_TOKEN_PAGE_2', 'PlantedTokenGamma'],
    ]),
  ) as { initialData: unknown; ytcfg: unknown };
  const rawContinuation = JSON.parse(
    plant(fixtureText('youtube', 'continuation.json'), [['Zero downtime database migrations', 'PlantedVideoTitleAlpha']]),
  ) as Record<string, unknown>;

  it('removes every planted marker, keeps structure and is deterministic', () => {
    const out = sanitize('youtube', raw);
    const text = JSON.stringify(out);
    for (const marker of MARKERS.slice(1)) expect(text).not.toContain(marker);
    expect(Object.keys(out as object)).toEqual(Object.keys(raw));
    expect(JSON.stringify(sanitize('youtube', raw))).toBe(text);
    expect(JSON.stringify(sanitize('youtube', rawContinuation))).not.toContain('PlantedVideoTitleAlpha');
  });

  it('still parses with the YouTube connector, first page and continuation', async () => {
    const first = sanitize('youtube', raw) as { initialData: unknown; ytcfg: unknown };
    const continuation = sanitize('youtube', rawContinuation);
    const empty = { initialData: { contents: { twoColumnBrowseResultsRenderer: {} } }, ytcfg: { LOGGED_IN: true } };
    const transport: YouTubeTransport = {
      firstPage: async (list) => ({ status: 200, ...(list === 'WL' ? first : empty) }),
      browse: async () => ({ status: 200, json: continuation }),
    };
    const connector = createYouTubeConnector({ origin: 'https://www.youtube.com', transport, now: () => NOW, pauseMs: 0 });
    const page = await connector.getPage(null, SIGNAL);
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.map((item) => item.id).join()).not.toContain('PLANTEDVID01');
    expect(page.next).not.toBeNull();
    const second = await connector.getPage(page.next, SIGNAL);
    expect(second.items.length).toBeGreaterThan(0);
  });
});

describe('x', () => {
  const MARKERS = ['zed_plant_h', 'Zed Plantedperson', 'PlantedBookmarkText', '1800000000000000001'];
  const rawText = plant(
    fixtureText('x', 'bookmarks-page.json')
      .replace(/synth_user_(\d+)/g, 'zed_plant_h$1')
      .replace(/Synthetic Person (\d+)/g, 'Zed Plantedperson $1'),
    [['Synthetic bookmark 1: sourdough starter hydration', 'PlantedBookmarkText sourdough starter hydration notes']],
  );
  const raw = JSON.parse(rawText) as unknown;

  it('removes planted handle, name, text and tweet id; keeps created_at', () => {
    const text = JSON.stringify(sanitize('x', raw));
    for (const marker of MARKERS) expect(text, marker).not.toContain(marker);
    expect(text).toContain('Wed Oct 10 20:19:24 +0000 2018');
    expect(text).toMatch(/"rest_id": ?"\d+"/);
  });

  it('still parses with the X connector into the same number of items', async () => {
    const out = JSON.stringify(sanitize('x', raw));
    const url = 'https://x.com/i/api/graphql/synthetic-id/Bookmarks?variables=%7B%7D';
    const before = await createXConnector({ session: fakeSession(rawText, url) }).getPage(null, SIGNAL);
    const after = await createXConnector({ session: fakeSession(out, url) }).getPage(null, SIGNAL);
    expect(after.items).toHaveLength(before.items.length);
    expect(after.items.length).toBeGreaterThan(0);
    for (const item of after.items) expect(item.id).toMatch(/^x:\d+$/);
  });
});

describe('linkedin', () => {
  const urnDate = (urn: string): number => Number(BigInt(urn.slice(urn.lastIndexOf(':') + 1)) >> 22n);
  const SAVED_URL = 'https://www.linkedin.com/my-items/saved-posts/';
  const planted: [string, string][] = [
    ['Ada Example', 'Planted Adaperson'],
    ['Grace Sample', 'Planted Graceperson'],
    ['Pricing for agencies: charge for outcomes', 'PlantedPostText for agencies: charge for outcomes'],
  ];

  for (const name of ['saved-cards.json', 'saved-json.json']) {
    it(`${name}: removes planted names and text, keeps the date bits, still parses`, async () => {
      const rawText = plant(fixtureText('linkedin', name), planted.filter(([from]) => fixtureText('linkedin', name).includes(from)));
      const out = sanitize('linkedin', JSON.parse(rawText)) as { cards?: { urn: string }[]; elements?: { urn?: string }[] };
      const text = JSON.stringify(out);
      for (const [, marker] of planted) expect(text).not.toContain(marker);
      const originals = [...fixtureText('linkedin', name).matchAll(/urn:li:activity:(\d+)/g)].map((m) => m[1]!);
      const outputs = [...text.matchAll(/urn:li:activity:(\d+)/g)].map((m) => m[1]!);
      expect(outputs).toHaveLength(originals.length);
      originals.forEach((original, index) => {
        expect(outputs[index]).not.toBe(original);
        expect(urnDate(`urn:li:activity:${outputs[index]}`)).toBe(urnDate(`urn:li:activity:${original}`));
      });
      const connector = createLinkedInConnector({ session: fakeSession(text, SAVED_URL), clock: () => NOW });
      const page = await connector.getPage(null, SIGNAL);
      expect(page.items.length).toBeGreaterThan(0);
    });
  }
});

describe('unknown fields and the leak check', () => {
  it('replaces an unknown free-text field and a known handle hiding in an unknown field', () => {
    const out = JSON.stringify(
      sanitize('x', { legacy: { screen_name: 'secrethandle', mystery: 'a sentence naming secrethandle and more', slug: 'secrethandle' } }),
    );
    expect(out).not.toContain('secrethandle');
    expect(out).not.toContain('sentence');
  });

  it('is repeatable and different seeds give different ids', () => {
    const input = { rest_id: '1800000000000000001' };
    expect(sanitize('x', input, { seed: 1 })).toEqual(sanitize('x', input, { seed: 1 }));
    expect(sanitize('x', input, { seed: 1 })).not.toEqual(sanitize('x', input, { seed: 2 }));
  });

  it('rejects an unknown platform', () => {
    expect(() => sanitize('reddit', {})).toThrow(/unknown platform/);
  });
});

describe('file paths', () => {
  function scratch() {
    const root = mkdtempSync(join(tmpdir(), 'diggit-sanitize-'));
    const rawRoot = join(root, 'spike', 'raw');
    const fixturesRoot = join(root, 'tests', 'fixtures');
    mkdirSync(rawRoot, { recursive: true });
    return { root, rawRoot, fixturesRoot };
  }

  it('writes a bundle as live-<name>.json files, one per recording, with no marker left', () => {
    const { root, rawRoot, fixturesRoot } = scratch();
    try {
      const input = join(rawRoot, 'x.json');
      writeFileSync(input, JSON.stringify({ platform: 'x', recordings: { 'page-1': { legacy: { screen_name: 'zed_planted_handle' } }, 'page-2': {} } }));
      const outDir = join(fixturesRoot, 'x');
      const written = sanitizeFile('x', input, outDir, { rawRoot, fixturesRoot });
      expect(written.map((file) => file.slice(outDir.length + 1)).sort()).toEqual(['live-page-1.json', 'live-page-2.json']);
      expect(readdirSync(outDir)).toHaveLength(2);
      expect(readFileSync(join(outDir, 'live-page-1.json'), 'utf8')).not.toContain('zed_planted_handle');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses an input outside the raw directory and an output outside the fixtures directory', () => {
    const { root, rawRoot, fixturesRoot } = scratch();
    try {
      const outside = join(root, 'elsewhere.json');
      writeFileSync(outside, '{}');
      expect(() => sanitizeFile('x', outside, join(fixturesRoot, 'x', 'live-a.json'), { rawRoot, fixturesRoot })).toThrow(/input must be under/);
      const input = join(rawRoot, 'a.json');
      writeFileSync(input, '{}');
      expect(() => sanitizeFile('x', input, join(root, 'out.json'), { rawRoot, fixturesRoot })).toThrow(/output must be/);
      expect(() => sanitizeFile('x', input, join(fixturesRoot, 'x', 'bookmarks-page.json'), { rawRoot, fixturesRoot })).toThrow(/output must be/);
      expect(() => sanitizeFile('linkedin', input, join(fixturesRoot, 'x', 'live-a.json'), { rawRoot, fixturesRoot })).toThrow(/output must be/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('the command line exits non-zero without a platform', () => {
    expect(() =>
      execFileSync('node', ['scripts/sanitize-fixture.mjs', 'in.json', 'out.json'], { cwd: process.cwd(), stdio: 'pipe' }),
    ).toThrow();
  });

  it('the spike raw directory is git-ignored', () => {
    const probe = 'spike/raw/diggit-ignore-probe.json';
    expect(execFileSync('git', ['check-ignore', probe], { cwd: process.cwd(), encoding: 'utf8' }).trim()).toBe(probe);
  });
});

describe('probe summaries carry structure only', () => {
  it('X: counts tweets and cursors, and the report holds none of the item text', async () => {
    const { summarizeXResponse } = await import('@/sync/spike-probe');
    const text = fixtureText('x', 'bookmarks-page.json');
    const summary = summarizeXResponse({
      seq: 1,
      status: 200,
      text,
      url: 'https://x.com/i/api/graphql/abc/Bookmarks?variables=%7B%22secret%22%3A1%7D',
    });
    expect(summary.isJson).toBe(true);
    expect(summary.tweetResults).toBeGreaterThan(0);
    expect(summary.path).toBe('/i/api/graphql/abc/Bookmarks');
    const serialised = JSON.stringify(summary);
    expect(serialised).not.toContain('sourdough');
    expect(serialised).not.toContain('secret');
  });

  it('LinkedIn: blanks urns in the path and never echoes text', async () => {
    const { summarizeLinkedInResponse } = await import('@/sync/spike-probe');
    const text = fixtureText('linkedin', 'saved-json.json');
    const summary = summarizeLinkedInResponse({
      seq: 1,
      status: 200,
      text,
      url: 'https://www.linkedin.com/voyager/api/x/urn:li:member:12345?q=1',
    });
    expect(summary.path).toBe('/voyager/api/x/urn');
    expect(JSON.stringify(summary)).not.toContain('Pricing');
  });
});
