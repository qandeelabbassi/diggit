import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRedditConnector } from '@/connectors/reddit';
import type { RawResponse, Transport } from '@/connectors/types';
import { sanitize } from '../scripts/sanitize-reddit-fixture.mjs';

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/reddit-synthetic/${name}`, import.meta.url), 'utf8')) as unknown;
}

const SAVED = fixture('saved-page.json');
const ME = fixture('me.json');

/** Strings that identify a person, a post or a community, from the fields that carry them. */
const IDENTIFYING_KEYS = new Set(['name', 'id', 'author', 'title', 'link_title', 'selftext', 'body', 'subreddit', 'permalink', 'display_name', 'url']);
const KEEP = new Set(['[removed]', '[deleted]', '']);

function collect(value: unknown, out: string[]): string[] {
  if (Array.isArray(value)) value.forEach((entry) => collect(entry, out));
  else if (typeof value === 'object' && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry === 'string' && IDENTIFYING_KEYS.has(key) && !KEEP.has(entry)) out.push(entry);
      else collect(entry, out);
    }
  }
  return out;
}

/** "path:type" for every node, with array indexes collapsed: the structure of a document. */
function shape(value: unknown, path = '$', out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    out.add(`${path}:array`);
    value.forEach((entry) => shape(entry, `${path}[]`, out));
  } else if (typeof value === 'object' && value !== null) {
    out.add(`${path}:object`);
    for (const [key, entry] of Object.entries(value)) shape(entry, `${path}.${key}`, out);
  } else {
    out.add(`${path}:${value === null ? 'null' : typeof value}`);
  }
  return out;
}

const text = (value: unknown) => JSON.stringify(value);

describe('sanitize', () => {
  it('is deterministic: the same input and seed give byte-identical JSON', () => {
    const first = text(sanitize(SAVED, { seed: 1 }));
    const second = text(sanitize(SAVED, { seed: 1 }));
    expect(second).toBe(first);
  });

  it('does not mutate its input', () => {
    const before = text(SAVED);
    sanitize(SAVED, { seed: 1 });
    expect(text(SAVED)).toBe(before);
  });

  it('gives a different output for a different seed', () => {
    expect(text(sanitize(SAVED, { seed: 2 }))).not.toBe(text(sanitize(SAVED, { seed: 1 })));
  });

  it('leaves no input username, id, title, body, subreddit or permalink in the output', () => {
    const output = text(sanitize(SAVED, { seed: 1 }));
    const identifying = collect(SAVED, []);
    expect(identifying.length).toBeGreaterThan(20);
    for (const value of identifying) {
      expect(output.includes(value), `output still contains ${JSON.stringify(value)}`).toBe(false);
    }
    // Words of the titles and permalink slugs must not survive either, not just whole strings.
    const lowered = output.toLowerCase();
    // Field names ("after") and the kept [removed] / [deleted] markers legitimately contain words.
    // The URL scheme, host and the "comments" path segment are structure, not identity.
    const structural = ['https', 'reddit', 'comment', 'comments', 'example', 'invalid'];
    const keyNames = [...shape(SAVED)]
      .flatMap((entry) => entry.split(':')[0]!.split('.'))
      .map((name) => name.replace('[]', '').toLowerCase());
    const fieldNames = new Set([...structural, ...keyNames]);
    const words = identifying
      .flatMap((value) => value.split(/[^A-Za-z0-9]+/))
      .filter((word) => word.length >= 5 && !'[removed][deleted]'.includes(word.toLowerCase()) && !fieldNames.has(word.toLowerCase()));
    for (const word of words) {
      expect(lowered.includes(word.toLowerCase()), `output still contains the word ${word}`).toBe(false);
    }
  });

  it('removes the account name from me.json', () => {
    const output = text(sanitize(ME, { seed: 1 }));
    expect(output.includes('diggit_tester')).toBe(false);
    expect(output).toContain('"kind":"t2"');
  });

  it('keeps field names, types, nesting and the child order', () => {
    const output = sanitize(SAVED, { seed: 1 });
    expect([...shape(output)].sort()).toEqual([...shape(SAVED)].sort());
  });

  it('keeps kinds, fullname prefixes and the [removed] / [deleted] markers', () => {
    const output = sanitize(SAVED, { seed: 1 }) as { data: { children: { kind: string; data: Record<string, unknown> }[] } };
    const input = SAVED as typeof output;
    expect(output.data.children.map((child) => child.kind)).toEqual(input.data.children.map((child) => child.kind));
    for (const [index, child] of output.data.children.entries()) {
      const original = input.data.children[index]!;
      expect(String(child.data.name).slice(0, 3)).toBe(String(original.data.name).slice(0, 3));
      for (const key of ['body', 'selftext', 'author', 'title']) {
        const was = original.data[key];
        if (was === '[removed]' || was === '[deleted]' || was === '') expect(child.data[key]).toBe(was);
      }
      expect(child.data.over_18).toBe(original.data.over_18);
      expect(child.data.created_utc).toBe(original.data.created_utc);
    }
    expect(text(output).match(/\[removed\]/g)).toHaveLength(text(SAVED).match(/\[removed\]/g)!.length);
    expect(text(output).match(/\[deleted\]/g)).toHaveLength(text(SAVED).match(/\[deleted\]/g)!.length);
  });

  it('maps one original to one replacement everywhere it appears', () => {
    const output = sanitize(SAVED, { seed: 1 }) as { data: { children: { data: Record<string, string> }[] } };
    const [, , , removedPost, deletedComment] = output.data.children;
    // Both are in r/askreddit in the input.
    expect(removedPost!.data.subreddit).toBe(deletedComment!.data.subreddit);
    const id = removedPost!.data.name!.slice(3);
    expect(removedPost!.data.permalink).toContain(`/comments/${id}/`);
  });

  it('keeps the 02-02 connector able to parse the sanitised page and account', async () => {
    const page = text(sanitize(SAVED, { seed: 1 }));
    const me = text(sanitize(ME, { seed: 1 }));
    const respond = (url: string, body: string): RawResponse => ({
      status: 200,
      url,
      redirected: false,
      contentType: 'application/json; charset=UTF-8',
      header: () => null,
      text: async () => body,
    });
    const transport: Transport = {
      async get(url) {
        return respond(url, url.includes('/api/me.json') ? me : page);
      },
    };
    const connector = createRedditConnector({ origin: 'http://127.0.0.1:4567', transport });
    const signal = new AbortController().signal;

    const account = await connector.account(signal);
    expect(account.name).toMatch(/^[A-Za-z0-9_-]{3,20}$/);
    const result = await connector.getPage(null, signal);

    expect(result.items).toHaveLength(7);
    expect(result.childCount).toBe(8);
    expect(result.skipped).toBe(1);
    expect(new Set(result.items.map((item) => item.id)).size).toBe(7);
    expect(result.items.some((item) => item.id.startsWith('reddit:t1_'))).toBe(true);
    expect(result.items.some((item) => item.id.startsWith('reddit:t3_'))).toBe(true);
  });
});
