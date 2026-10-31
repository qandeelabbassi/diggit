import { describe, expect, it } from 'vitest';
import { buildStandardLibrary } from '@/demo/standard-library';

const NOW = Date.UTC(2026, 10, 1, 12);
const items = buildStandardLibrary(NOW);

describe('buildStandardLibrary', () => {
  it('builds 40 items with unique ids', () => {
    expect(items).toHaveLength(40);
    expect(new Set(items.map((i) => i.id)).size).toBe(40);
  });

  it('splits platforms 10 X, 11 Reddit, 10 YouTube, 9 LinkedIn', () => {
    const count = (p: string) => items.filter((i) => i.platform === p).length;
    expect([count('x'), count('reddit'), count('youtube'), count('linkedin')]).toEqual([10, 11, 10, 9]);
  });

  it('has 38 saved and 2 posted items', () => {
    expect(items.filter((i) => i.dateKind === 'saved')).toHaveLength(38);
    expect(items.filter((i) => i.dateKind === 'posted')).toHaveLength(2);
  });

  it('uses platform:demo-NN ids that match the item platform', () => {
    for (const item of items) {
      expect(item.id).toMatch(/^(x|reddit|youtube|linkedin):demo-\d{2}$/);
      expect(item.id.startsWith(`${item.platform}:`)).toBe(true);
    }
  });

  it('links only to same-extension sample pages, never a real platform', () => {
    for (const item of items) {
      expect(item.url.startsWith('/app.html#/sample/')).toBe(true);
      expect(item.url).toBe(`/app.html#/sample/${encodeURIComponent(item.id)}`);
    }
  });

  it('gives every YouTube item a video thumbnail with a duration', () => {
    const videos = items.filter((i) => i.platform === 'youtube');
    for (const v of videos) {
      expect(v.media?.kind).toBe('video');
      expect(v.media?.duration).toMatch(/^\d+:\d{2}$/);
      expect(v.media?.thumbnail).toMatch(/^\/demo-thumbs\/thumb-[1-6]\.svg$/);
    }
  });

  it('has exactly 5 image items, none of them YouTube', () => {
    const images = items.filter((i) => i.media?.kind === 'image');
    expect(images).toHaveLength(5);
    expect(images.every((i) => i.platform !== 'youtube')).toBe(true);
  });

  it('marks every item as demo', () => {
    expect(items.every((i) => i.isDemo === 1)).toBe(true);
  });

  it('is identical for the same now and shifts with now', () => {
    expect(buildStandardLibrary(NOW)).toEqual(items);
    const later = buildStandardLibrary(NOW + 86_400_000);
    expect(later[0]!.sortDate - items[0]!.sortDate).toBe(86_400_000);
  });

  it('spans about 2 days to about 2 years back', () => {
    const days = items.map((i) => (NOW - i.sortDate) / 86_400_000);
    expect(Math.min(...days)).toBe(2);
    expect(Math.max(...days)).toBeGreaterThan(600);
  });
});
