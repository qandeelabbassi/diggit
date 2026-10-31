import { describe, expect, it } from 'vitest';
import { snippet } from '@/lib/snippet';

const FILLER = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor ';

describe('snippet', () => {
  it('starts at the beginning when the match is early', () => {
    const text = 'a short intro with pricing right here and more words after it';
    expect(snippet(text, new Set(['pricing']))).toBe(text);
  });

  it('starts at the beginning when there are no terms', () => {
    const text = `${FILLER}${FILLER}needle at the end`;
    expect(snippet(text, new Set())).toBe(text);
  });

  it('starts at a word boundary about 40 characters before a late match, with an ellipsis', () => {
    const text = `${FILLER.repeat(5)}needle then the rest of the sentence`;
    const out = snippet(text, new Set(['needle']));
    expect(out.startsWith('…')).toBe(true);
    const body = out.slice(1);
    expect(text.endsWith(body)).toBe(true);
    // The window starts on a word boundary, never mid-word.
    expect(text[text.length - body.length - 1]).toBe(' ');
    const at = body.indexOf('needle');
    expect(at).toBeGreaterThanOrEqual(38);
    expect(at).toBeLessThan(60);
  });

  it('matches a stemmed or accented form the way the engine does', () => {
    const text = `${FILLER.repeat(5)}Zoë wrote it`;
    expect(snippet(text, new Set(['zoe'])).startsWith('…')).toBe(true);
  });

  it('keeps the window short so long texts stay cheap to highlight', () => {
    const text = 'word '.repeat(600);
    expect(snippet(text, new Set()).length).toBeLessThanOrEqual(321);
  });

  it('does not start a window when the first match is at the 64 character limit', () => {
    const text = `${'x'.repeat(63)} needle tail`;
    expect(snippet(text, new Set(['needle'])).startsWith('…')).toBe(false);
  });
});
