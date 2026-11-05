import { describe, expect, it } from 'vitest';
import type { Item } from '@/db/db';
import { buildEmbedText, PLACEHOLDERS, TEXT_VERSION } from '@/embed/embed-text';

let counter = 0;
function make(over: Partial<Item>): Item {
  counter += 1;
  return {
    id: over.id ?? `reddit:t${counter}`,
    platform: 'reddit',
    author: 'sam',
    text: '',
    url: '/app.html',
    dateKind: 'saved',
    sortDate: 1_000_000 + counter,
    isDemo: 1,
    ...over,
  };
}

describe('buildEmbedText', () => {
  it('exports a text version', () => {
    expect(TEXT_VERSION).toBe(1);
    expect(PLACEHOLDERS.has('[removed]')).toBe(true);
  });

  it('emits context line, title, body in that order', () => {
    const item = make({ context: 'agency', author: 'sam', title: 'Pricing', text: 'How we charge' });
    expect(buildEmbedText(item)).toBe('Reddit · r/agency · u/sam\nPricing\nHow we charge');
  });

  it('strips a leading r/ and u/ so demo items match connector items', () => {
    const a = buildEmbedText(make({ context: 'r/agency', author: 'u/sam', title: 'Pricing', text: 'b' }));
    const b = buildEmbedText(make({ context: 'agency', author: 'sam', title: 'Pricing', text: 'b' }));
    expect(a).toBe(b);
  });

  it('uses bare values on non-Reddit platforms', () => {
    const t = buildEmbedText(make({ platform: 'x', context: undefined, author: 'Ada', text: 'hello there' }));
    expect(t).toBe('X · Ada\nhello there');
  });

  it('drops a placeholder title and keeps the body', () => {
    const t = buildEmbedText(make({ context: 'agency', title: '[removed]', text: 'real body' }));
    expect(t).toBe('Reddit · r/agency · u/sam\nreal body');
  });

  it('drops a placeholder body (case-insensitive, trimmed) and keeps the title', () => {
    const t = buildEmbedText(make({ platform: 'youtube', title: 'A video', text: '  [Deleted video] ' }));
    expect(t).toBe('YouTube · sam\nA video');
  });

  it('returns null when every field is a placeholder or empty', () => {
    expect(buildEmbedText(make({ title: '[removed]', text: '[deleted]' }))).toBeNull();
    expect(buildEmbedText(make({ text: '   ' }))).toBeNull();
  });

  it('returns null for a comment with an empty body even with a title', () => {
    expect(buildEmbedText(make({ kind: 'comment', title: 'Thread title', text: '' }))).toBeNull();
    expect(buildEmbedText(make({ kind: 'comment', title: 'Thread title', text: '[removed]' }))).toBeNull();
  });

  it('only matches placeholders as whole fields', () => {
    const t = buildEmbedText(make({ text: 'the post was [removed] by a mod' }));
    expect(t).toContain('[removed]');
  });

  it('pre-truncates a 10,000-character item to 1,500 code units', () => {
    const t = buildEmbedText(make({ text: 'a'.repeat(10_000) })) as string;
    expect(t.length).toBe(1500);
  });

  it('does not split a surrogate pair at the cut', () => {
    const prefix = 'Reddit · u/sam\n';
    // Place an emoji so its high surrogate is the 1,500th unit.
    const text = 'a'.repeat(1500 - prefix.length - 1) + '😀' + 'tail';
    const t = buildEmbedText(make({ text })) as string;
    expect(t.length).toBe(1499);
    const last = t.charCodeAt(t.length - 1);
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
  });
});
