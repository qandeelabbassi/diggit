// Turns raw live Reddit recordings (spike/raw, gitignored) into committable fixtures with no
// personal data. Deterministic: the same input and seed always give the same bytes.
//   node scripts/sanitize-reddit-fixture.mjs <rawDir> <outDir> [seed]
//
// Rewrites by field name: usernames, fullnames and ids, titles, bodies, subreddits, permalinks and
// URLs. Structure, field types, t1_/t3_ prefixes and [removed]/[deleted] markers are kept; numbers
// and booleans are left alone. Any string under a field the script does not know is replaced unless
// it is a short enum-like word, so a new Reddit field cannot leak text by default.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { fileURLToPath } from 'node:url';

const MARKERS = new Set(['[removed]', '[deleted]']);
const FILLER_WORDS = ['lorem', 'ipsum', 'dolor', 'amet', 'elit', 'tempor', 'magna', 'aliqua', 'veniam', 'nostrud', 'ullamco', 'labore'];
const REDDIT_ORIGIN = /^https?:\/\/(?:www\.|old\.)?reddit\.com/i;
const FULLNAME = /^(t\d)_(.+)$/;
const ENUM_LIKE = /^[A-Za-z][A-Za-z0-9_]{0,24}$/;
const THUMBNAIL_SENTINELS = new Set(['', 'self', 'default', 'nsfw', 'spoiler', 'image']);

const USER_KEYS = new Set(['author', 'link_author']);
const SUBREDDIT_KEYS = new Set(['subreddit', 'display_name']);
const ID_KEYS = new Set(['id', 'parent_id', 'link_id', 'after', 'before', 'subreddit_id', 'author_fullname', 'crosspost_parent', 'lastAfter']);
const TEXT_KEYS = new Set([
  'title',
  'link_title',
  'selftext',
  'selftext_html',
  'body',
  'body_html',
  'public_description',
  'description',
  'author_flair_text',
  'link_flair_text',
]);
const PERMALINK_KEYS = new Set(['permalink', 'link_permalink']);
const URL_KEYS = new Set(['url', 'url_overridden_by_dest', 'link_url', 'thumbnail', 'domain']);

/** Small seeded PRNG (same as the fake Reddit server's). */
function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * One sanitiser holds the original-to-replacement maps, so a name replaced in one file is replaced
 * the same way in the next. `sanitize(json)` mutates nothing and returns a new value.
 */
export function createSanitizer({ seed = 1 } = {}) {
  const rand = mulberry32(seed);
  const idOffset = seed * 7919;
  const maps = { ids: new Map(), users: new Map(), subs: new Map(), texts: new Map(), urls: new Map(), slugs: new Map() };
  /** Original strings that identify something; unknown-field strings equal to one are replaced. */
  const known = new Set();

  const remember = (value) => {
    if (typeof value === 'string' && value.length >= 3 && !MARKERS.has(value)) known.add(value);
  };
  const mapped = (map, original, make) => {
    let replacement = map.get(original);
    if (replacement === undefined) {
      replacement = make(map.size);
      map.set(original, replacement);
    }
    return replacement;
  };

  const idFor = (original) =>
    mapped(maps.ids, original, (n) => (idOffset + n).toString(36).padStart(6, '0'));
  const userFor = (original) => (MARKERS.has(original) ? original : mapped(maps.users, original, (n) => `user_${n + 1}`));
  const subFor = (original) => mapped(maps.subs, original, (n) => `sub_${n + 1}`);

  function fullnameFor(value) {
    const match = FULLNAME.exec(value);
    return match ? `${match[1]}_${idFor(match[2])}` : idFor(value);
  }

  function textFor(original) {
    if (original === '' || MARKERS.has(original)) return original;
    return mapped(maps.texts, original, () => {
      let filler = '';
      while (filler.length < original.length) {
        filler += `${FILLER_WORDS[Math.floor(rand() * FILLER_WORDS.length)]} `;
      }
      return filler.slice(0, original.length);
    });
  }

  function permalinkFor(original) {
    // ['', 'r', sub, 'comments', postId, slug, commentId, '']
    const parts = original.split('/');
    if (parts[1] !== 'r' || parts[3] !== 'comments') {
      return mapped(maps.urls, original, (n) => `/r/${subFor('unknown')}/comments/${idFor(`unknown${n}`)}/`);
    }
    if (parts[2]) parts[2] = subFor(parts[2]);
    if (parts[4]) parts[4] = idFor(parts[4]);
    if (parts[5]) parts[5] = mapped(maps.slugs, parts[5], (n) => `post_${n + 1}`);
    if (parts[6]) parts[6] = idFor(parts[6]);
    return parts.join('/');
  }

  function urlFor(original) {
    const reddit = REDDIT_ORIGIN.exec(original);
    if (reddit) {
      const pathname = original.slice(reddit[0].length).split(/[?#]/)[0];
      return `https://www.reddit.com${permalinkFor(pathname)}`;
    }
    return mapped(maps.urls, original, (n) => `https://example.invalid/u${n + 1}`);
  }

  /** Pre-pass: remember the strings that identify things, for the unknown-field backstop. */
  function collect(value) {
    if (Array.isArray(value)) return value.forEach(collect);
    if (!isRecord(value)) return;
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry === 'string') {
        if (USER_KEYS.has(key) || SUBREDDIT_KEYS.has(key) || ID_KEYS.has(key) || key === 'name') {
          remember(entry);
          const match = FULLNAME.exec(entry);
          if (match) remember(match[2]);
        } else if (PERMALINK_KEYS.has(key) || key === 'url') {
          entry.split(/[/?#]/).forEach(remember);
        }
      } else collect(entry);
    }
  }

  function rewriteString(key, value) {
    if (key === 'kind') return value;
    if (key === 'name') {
      if (FULLNAME.test(value)) return fullnameFor(value);
      return userFor(value);
    }
    if (USER_KEYS.has(key)) return userFor(value);
    if (SUBREDDIT_KEYS.has(key)) return subFor(value);
    if (key === 'subreddit_name_prefixed') {
      if (value.startsWith('r/')) return `r/${subFor(value.slice(2))}`;
      if (value.startsWith('u/')) return `u/${userFor(value.slice(2))}`;
      return textFor(value);
    }
    if (ID_KEYS.has(key)) return value === '' ? value : fullnameFor(value);
    if (TEXT_KEYS.has(key)) return textFor(value);
    if (PERMALINK_KEYS.has(key)) return permalinkFor(value);
    if (key === 'thumbnail' && THUMBNAIL_SENTINELS.has(value)) return value;
    if (URL_KEYS.has(key)) return urlFor(value);
    // Unknown field: keep only short enum-like words that identify nothing.
    if (/^https?:\/\//i.test(value)) return urlFor(value);
    if (FULLNAME.test(value)) return fullnameFor(value);
    if (MARKERS.has(value) || value === '') return value;
    if (ENUM_LIKE.test(value) && !known.has(value)) return value;
    return textFor(value);
  }

  function rewrite(key, value) {
    if (typeof value === 'string') return rewriteString(key, value);
    if (Array.isArray(value)) return value.map((entry) => rewrite(key, entry));
    if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(k, v)]));
    return value;
  }

  return {
    sanitize(json) {
      collect(json);
      return rewrite('', json);
    },
    /** The replacement for a fullname seen in a report (e.g. the last `after`). */
    fullname: (value) => (typeof value === 'string' ? fullnameFor(value) : value),
    /** For non-JSON bodies (a login or block page): every remembered identifier becomes [redacted]. */
    scrubText(text) {
      let out = text;
      for (const token of [...known].sort((a, b) => b.length - a.length)) out = out.split(token).join('[redacted]');
      return out;
    },
  };
}

export function sanitize(json, { seed = 1 } = {}) {
  return createSanitizer({ seed }).sanitize(json);
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function emit(outDir, name, body, sanitizer) {
  if (body === undefined || body === null) return;
  if (typeof body === 'string') {
    fs.writeFileSync(path.join(outDir, `${name}.html`), sanitizer.scrubText(body));
    return;
  }
  writeJson(path.join(outDir, `${name}.json`), sanitizer.sanitize(body));
}

/** Probe reports (from `diggitTestHooks.probeReddit`) and plain Reddit JSON are both accepted. */
export function sanitizeDirectory(rawDir, outDir, { seed = 1 } = {}) {
  if (path.resolve(rawDir) === path.resolve(outDir)) throw new Error('rawDir and outDir must differ');
  fs.mkdirSync(outDir, { recursive: true });
  const sanitizer = createSanitizer({ seed });
  const written = [];
  for (const file of fs.readdirSync(rawDir).filter((name) => name.endsWith('.json')).sort()) {
    const base = file.replace(/\.json$/, '');
    const parsed = JSON.parse(fs.readFileSync(path.join(rawDir, file), 'utf8'));
    if (isRecord(parsed) && isRecord(parsed.raw)) {
      const { raw, ...report } = parsed;
      emit(outDir, `${base}.me`, raw.me, sanitizer);
      (Array.isArray(raw.pages) ? raw.pages : []).forEach((page, index) => emit(outDir, `${base}.page-${index + 1}`, page, sanitizer));
      emit(outDir, `${base}.past-end`, raw.pastEnd, sanitizer);
      emit(outDir, `${base}.stale`, raw.stale, sanitizer);
      if (isRecord(report.walk) && 'lastAfter' in report.walk) report.walk.lastAfter = sanitizer.fullname(report.walk.lastAfter);
      writeJson(path.join(outDir, `${base}.report.json`), report);
    } else {
      emit(outDir, base, parsed, sanitizer);
    }
    written.push(file);
  }
  return written;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [rawDir, outDir, seed] = process.argv.slice(2);
  if (!rawDir || !outDir) {
    console.error('usage: node scripts/sanitize-reddit-fixture.mjs <rawDir> <outDir> [seed]');
    process.exit(1);
  }
  const written = sanitizeDirectory(rawDir, outDir, { seed: seed ? Number(seed) : 1 });
  console.log(`sanitised ${written.length} recording(s) into ${outDir}`);
}
