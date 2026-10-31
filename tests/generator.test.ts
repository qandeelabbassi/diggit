import { describe, expect, it } from 'vitest';
import { KeywordEngine } from '@/search/engine';
import { NONSENSE_WORD, RARE_TYPO, RARE_WORD, VOCABULARY, generateLibrary } from '@/demo/generator';

const NOW = Date.UTC(2026, 10, 1, 12);
const DAY = 86_400_000;

describe('generateLibrary', () => {
  it('returns identical ids, text and dates for the same seed and now', () => {
    const a = generateLibrary(10_000, NOW);
    const b = generateLibrary(10_000, NOW);
    expect(a).toHaveLength(10_000);
    expect(b.map((i) => [i.id, i.text, i.sortDate])).toEqual(a.map((i) => [i.id, i.text, i.sortDate]));
  });

  it('produces 50,000 items with unique ids', () => {
    const items = generateLibrary(50_000, NOW);
    expect(items).toHaveLength(50_000);
    expect(new Set(items.map((i) => i.id)).size).toBe(50_000);
  });

  it('covers all platforms and both date kinds within two days to about two years back', () => {
    const items = generateLibrary(10_000, NOW);
    expect(new Set(items.map((i) => i.platform))).toEqual(new Set(['x', 'reddit', 'youtube', 'linkedin']));
    expect(new Set(items.map((i) => i.dateKind))).toEqual(new Set(['posted', 'saved']));
    const ages = items.map((i) => (NOW - i.sortDate) / DAY);
    expect(Math.min(...ages)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...ages)).toBeLessThanOrEqual(740);
    expect(Math.max(...ages)).toBeGreaterThan(600);
  });

  it('uses the demo id and url shapes and marks every item isDemo 1', () => {
    for (const item of generateLibrary(1_000, NOW)) {
      expect(item.isDemo).toBe(1);
      expect(item.id).toMatch(/^(x|reddit|youtube|linkedin):demo-g\d{5}$/);
      expect(item.id.startsWith(`${item.platform}:`)).toBe(true);
      expect(item.url).toBe(`/app.html#/sample/${encodeURIComponent(item.id)}`);
    }
  });

  it('gives every YouTube item a video thumbnail with a duration', () => {
    const videos = generateLibrary(2_000, NOW).filter((i) => i.platform === 'youtube');
    expect(videos.length).toBeGreaterThan(100);
    for (const item of videos) {
      expect(item.media?.kind).toBe('video');
      expect(item.media?.duration).toMatch(/^\d+:\d{2}$/);
      expect(item.media?.thumbnail).toMatch(/^\/demo-thumbs\/thumb-[1-6]\.svg$/);
    }
  });

  it('includes the edge items the visual tests need', () => {
    const items = generateLibrary(10_000, NOW);
    expect(items.some((i) => i.text.length === 2_000)).toBe(true);
    expect(items.some((i) => i.context?.length === 80)).toBe(true);
    expect(items.some((i) => /^\S{200}$/.test(i.text))).toBe(true);
    expect(items.some((i) => /[ëéöü]/.test(i.author))).toBe(true);
    expect(items.some((i) => i.text.includes('🚀'))).toBe(true);
    expect(items.some((i) => i.platform === 'reddit' && i.title === undefined)).toBe(true);
    expect(items.some((i) => i.platform === 'youtube' && (i.title?.length ?? 0) > 100)).toBe(true);
    // Two items share a rare word; one of them spells it with a one-letter typo.
    expect(items.filter((i) => i.text.includes(RARE_WORD))).toHaveLength(1);
    expect(items.filter((i) => i.text.includes(RARE_TYPO))).toHaveLength(1);
  });

  it('has a vocabulary of at least 300 distinct words', () => {
    expect(new Set(VOCABULARY).size).toBeGreaterThanOrEqual(300);
    expect(new Set(VOCABULARY).size).toBe(VOCABULARY.length);
  });

  it('makes a rare word match few items and a nonsense word match none', () => {
    const engine = new KeywordEngine();
    engine.add(generateLibrary(10_000, NOW));
    const rare = engine.search(RARE_WORD).ids.length;
    expect(rare).toBe(2); // the exact spelling and, through fuzzy matching, the typo
    expect(rare).toBeLessThan(100);
    expect(engine.search(NONSENSE_WORD).ids).toEqual([]);
  });
});
