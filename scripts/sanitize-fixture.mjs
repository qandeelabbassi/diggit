// Turns a raw live recording of YouTube, X or LinkedIn (spike/raw, gitignored) into a committable fixture with
// no personal data. Deterministic: the same input, platform and seed always give the same bytes.
//   node scripts/sanitize-fixture.mjs --platform youtube|x|linkedin <input> <output> [--seed N]
//
// The input must sit under spike/raw and the output under tests/fixtures/<platform>/. A plain JSON input is
// written to one output file named live-*.json; a bundle ({ platform, recordings: { name: json } }, what the
// spike probes store) is written to the output directory as live-<name>.json, one file per recording.
//
// Rewrites by field name (see the key sets below); structure and key order are kept, numbers and booleans are
// left alone. Any string under a field the script does not know is replaced unless it is a short enum-like word
// that identifies nothing, so a new platform field cannot leak text by default. A final check refuses to write
// an output that still contains an identifying string from the input. Reddit has its own sanitiser; this file
// never touches it.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { fileURLToPath } from 'node:url';

export const PLATFORMS = ['youtube', 'x', 'linkedin'];

const FILLER_WORDS = ['lorem', 'ipsum', 'dolor', 'amet', 'elit', 'tempor', 'magna', 'aliqua', 'veniam', 'nostrud', 'ullamco', 'labore'];
const ENUM_LIKE = /^[A-Za-z][A-Za-z0-9_.:-]{0,60}$/;
const LONG_DIGITS = /\d{10,25}/g;
const URN = /urn:li:[A-Za-z_]+:[A-Za-z0-9_,:()-]+/g;
/** Strings that identify nothing and that connectors read: a duration, a relative age, a count. */
const PRESERVE = [
  /^\d{1,2}(:\d{2}){1,2}$/,
  /^(Streamed |Premiered |Updated )?(today|yesterday|\d+ (second|minute|hour|day|week|month|year)s? ago)$/i,
  /^[\d,.]+[KMB]? (views?|videos?|watching|subscribers?|likes?)$/i,
];

const YT_TEXT = ['text', 'simpleText', 'content', 'label', 'title', 'description', 'snippet', 'accessibilityLabel', 'ownerText'];
const X_TEXT = ['full_text', 'text', 'description', 'location', 'url_title', 'title'];
const LI_TEXT = ['text', 'headline', 'occupation', 'subtitle', 'description', 'commentary', 'summary', 'title', 'content', 'location', 'accessibilityText', 'a11yText'];
const OPAQUE = {
  youtube: ['trackingParams', 'clickTrackingParams', 'visitorData', 'params', 'DATASYNC_ID', 'DELEGATED_SESSION_ID', 'INNERTUBE_API_KEY', 'VISITOR_DATA', 'rolloutToken', 'eventId', 'sessionId', 'playlistSetVideoId', 'serializedShareEntity', 'sig'],
  x: ['cursor', 'next_cursor'],
  linkedin: ['trackingId', 'trackingUrn', 'tracking', 'trackingCode', 'csrfToken'],
};
const TOKEN_KEYS = { youtube: ['token', 'continuation'], x: [], linkedin: [] };
const URL_KEYS = [
  'url', 'expanded_url', 'display_url', 'media_url_https', 'profile_image_url_https', 'profile_banner_url', 'canonicalBaseUrl',
  'rootUrl', 'navigationUrl', 'permalink', 'link', 'baseUrl', 'thumbnailUrl', 'profileUrl', 'actorUrl', 'fileIdentifyingUrlPathSegment',
];
const HANDLE_KEYS = { youtube: [], x: ['screen_name'], linkedin: ['publicIdentifier', 'vanityName'] };
const NAME_KEYS = { youtube: [], x: ['name'], linkedin: ['name', 'author', 'firstName', 'lastName', 'authorName', 'actorName'] };
const USER_SCOPES = new Set(['user_results', 'author_results', 'user', 'user_result']);

/** Small seeded PRNG (same as the Reddit sanitiser's). */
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
 * One sanitiser holds the original-to-replacement maps, so a value replaced in one recording is replaced the
 * same way in the next. `sanitize(json)` mutates nothing and returns a new value.
 */
export function createSanitizer(platform, { seed = 1 } = {}) {
  if (!PLATFORMS.includes(platform)) throw new Error(`unknown platform: ${platform}`);
  const rand = mulberry32(seed);
  const offset = seed * 7919;
  const maps = { ids: new Map(), handles: new Map(), names: new Map(), texts: new Map(), urls: new Map(), tokens: new Map(), opaque: new Map() };
  /** Original identifying strings, for the unknown-field backstop and the final leak check. */
  const known = new Set();

  const mapped = (map, original, make) => {
    let replacement = map.get(original);
    if (replacement === undefined) {
      replacement = make(map.size);
      map.set(original, replacement);
    }
    return replacement;
  };
  const remember = (value) => {
    if (typeof value === 'string' && value.length >= 4) known.add(value);
  };

  const preserved = (value) => PRESERVE.some((pattern) => pattern.test(value));

  function textFor(original) {
    if (original === '' || preserved(original)) return original;
    return mapped(maps.texts, original, () => {
      let filler = '';
      while (filler.length < original.length) filler += `${FILLER_WORDS[Math.floor(rand() * FILLER_WORDS.length)]} `;
      return filler.slice(0, original.length);
    });
  }

  /**
   * A long numeric id (a tweet, a LinkedIn activity). The low 22 bits of a snowflake id are a counter, replaced
   * by a per-original number so ids stay unique and distinct. LinkedIn keeps the time bits exactly (the connector
   * derives the saved date from them); X keeps them to the whole second only, since `created_at` already carries
   * the date and the exact millisecond identifies a post.
   */
  function numericFor(original) {
    return mapped(maps.ids, original, (n) => {
      const value = BigInt(original);
      if (value < 1n << 40n) return String(offset + 1_000_000 + n);
      let time = value >> 22n;
      if (platform === 'x') time -= time % 1000n;
      // Counter bits: a seeded bijection of n on 21 bits, with bit 21 set so the result never equals the original of a
      // sparse (low-counter) id and two seeds give different ids.
      return String((time << 22n) | BigInt((((n + seed) * 40503) & 0x1fffff) | 0x200000));
    });
  }
  const withIds = (value) => (platform === 'youtube' ? value : value.replace(LONG_DIGITS, (digits) => numericFor(digits)));

  const opaqueFor = (original) => mapped(maps.opaque, original, (n) => `SYNTHETIC_${n + 1}`);
  const tokenFor = (original) => mapped(maps.tokens, original, (n) => `SYN_TOKEN_${n + 1}`);
  const handleFor = (original) =>
    mapped(maps.handles, original, (n) => (platform === 'x' ? `synth_user_${n + 1}` : `synth-user-${n + 1}`));
  const nameFor = (original) => mapped(maps.names, original, (n) => `Synthetic Person ${n + 1}`);

  function videoIdFor(original) {
    return mapped(maps.ids, `v:${original}`, (n) => `Syn${(offset + n).toString(36).padStart(8, '0')}`.slice(0, 11));
  }
  function channelIdFor(original) {
    return mapped(maps.ids, `c:${original}`, (n) => `UCsyn${String(offset + n).padStart(19, '0')}`.slice(0, 24));
  }

  function urnFor(value) {
    return value.replace(URN, (urn) => {
      const [, type, ...rest] = urn.split(':').slice(1);
      return `urn:li:${type}:${rest
        .join(':')
        .split(/([,():])/)
        .map((piece) => {
          if (/^\d{10,25}$/.test(piece)) return numericFor(piece);
          if (/^[A-Za-z0-9_-]{6,}$/.test(piece)) return mapped(maps.opaque, piece, (n) => `SYNID${n + 1}`);
          return piece;
        })
        .join('')}`;
    });
  }

  function urlFor(original) {
    if (original === '') return original;
    return mapped(maps.urls, original, (n) => {
      const watch = /[?&]v=([A-Za-z0-9_-]{11})/.exec(original) ?? /\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//.exec(original);
      if (watch) return `https://i.ytimg.com/vi/${videoIdFor(watch[1])}/default.jpg`;
      const status = /\/status\/(\d{10,25})/.exec(original);
      if (status) return `https://x.com/synth/status/${numericFor(status[1])}`;
      return `https://example.invalid/u${n + 1}`;
    });
  }

  /** Pre-pass: remember the strings that identify things, for the backstop and the leak check. */
  function collect(value, key = '') {
    if (Array.isArray(value)) return value.forEach((entry) => collect(entry, key));
    if (!isRecord(value)) {
      if (typeof value === 'string') {
        const identity = [...HANDLE_KEYS[platform], ...NAME_KEYS[platform], 'videoId', 'browseId', 'channelId', 'rest_id', 'urn', 'entityUrn'];
        const texts = platform === 'youtube' ? YT_TEXT : platform === 'x' ? X_TEXT : LI_TEXT;
        if (identity.includes(key) || (texts.includes(key) && value.length >= 8 && !preserved(value))) remember(value);
        for (const match of value.match(LONG_DIGITS) ?? []) remember(match);
      }
      return;
    }
    for (const [k, v] of Object.entries(value)) collect(v, k);
  }

  function rewriteString(key, value, inUser) {
    if (value === '') return value;
    if (key.startsWith('$') || key === '__typename') return value;
    if (key === 'created_at' && platform === 'x') return inUser ? 'Mon Jan 01 00:00:00 +0000 2018' : value;
    if (value.startsWith('urn:li:') || key === 'entityUrn' || /urn$/i.test(key)) return value.startsWith('urn:li:') ? urnFor(value) : opaqueFor(value);
    if (TOKEN_KEYS[platform].includes(key)) return tokenFor(value);
    if (platform === 'x' && key === 'value' && !/\s/.test(value) && value.length >= 8 && !/^\d+$/.test(value)) return opaqueFor(value);
    if (OPAQUE[platform].includes(key)) return opaqueFor(value);
    if (HANDLE_KEYS[platform].includes(key)) return handleFor(value);
    if (NAME_KEYS[platform].includes(key)) return nameFor(value);
    if (platform === 'youtube') {
      if (key === 'videoId') return videoIdFor(value);
      if (key === 'browseId' || key === 'channelId' || key === 'externalChannelId') return /^UC/.test(value) ? channelIdFor(value) : opaqueFor(value);
      if (key === 'playlistId' && value !== 'WL' && value !== 'LL') return opaqueFor(value);
    }
    if (platform === 'x' && key === 'rest_id' && /^\d+$/.test(value) && value.length >= 10) return numericFor(value);
    if (URL_KEYS.includes(key)) return urlFor(value);
    if ((platform === 'youtube' ? YT_TEXT : platform === 'x' ? X_TEXT : LI_TEXT).includes(key)) return textFor(value);
    // Unknown field: keep only short enum-like words that identify nothing.
    if (/^https?:\/\//i.test(value)) return urlFor(value);
    if (/\s/.test(value) || value.length > 80) return textFor(value);
    const swapped = withIds(value);
    if (!ENUM_LIKE.test(swapped) && !/^\d{1,9}$/.test(swapped) && !/^[\d.]+$/.test(swapped)) return textFor(value);
    if (known.has(value)) return textFor(value);
    for (const token of known) if (token.length >= 5 && value.includes(token)) return textFor(value);
    return swapped;
  }

  function rewrite(key, value, inUser) {
    if (typeof value === 'string') return rewriteString(key, value, inUser);
    if (Array.isArray(value)) return value.map((entry) => rewrite(key, entry, inUser));
    if (isRecord(value)) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(k, v, inUser || USER_SCOPES.has(k))]));
    }
    return value;
  }

  return {
    sanitize(json) {
      collect(json);
      return rewrite('', json, false);
    },
    /** Throws, naming only a count, when the output still holds an identifying string from the input. */
    assertClean(output) {
      const serialised = JSON.stringify(output);
      let leaks = 0;
      for (const token of known) if (serialised.includes(token)) leaks += 1;
      if (leaks > 0) throw new Error(`refusing to write: ${leaks} identifying string(s) from the input survived sanitising`);
    },
  };
}

export function sanitize(platform, json, { seed = 1 } = {}) {
  const sanitizer = createSanitizer(platform, { seed });
  const out = sanitizer.sanitize(json);
  sanitizer.assertClean(out);
  return out;
}

const within = (parent, child) => {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const safeName = (name) => name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/\.json$/, '');

/**
 * The file-level entry point. `rawRoot` and `fixturesRoot` default to spike/raw and tests/fixtures under the
 * current directory; the checks are what keep a raw recording from being read from, or written to, anywhere else.
 */
export function sanitizeFile(platform, input, output, { seed = 1, rawRoot = 'spike/raw', fixturesRoot = 'tests/fixtures' } = {}) {
  if (!PLATFORMS.includes(platform)) throw new Error(`unknown platform: ${platform}`);
  if (!within(rawRoot, input)) throw new Error(`input must be under ${rawRoot}`);
  const outDir = path.join(fixturesRoot, platform);
  const parsed = JSON.parse(fs.readFileSync(input, 'utf8'));
  const sanitizer = createSanitizer(platform, { seed });
  const written = [];
  if (isRecord(parsed) && isRecord(parsed.recordings)) {
    if (parsed.platform !== platform) throw new Error(`bundle is for ${String(parsed.platform)}, not ${platform}`);
    if (path.resolve(output) !== path.resolve(outDir)) throw new Error(`a bundle's output must be ${outDir}`);
    fs.mkdirSync(outDir, { recursive: true });
    for (const [name, recording] of Object.entries(parsed.recordings).sort(([a], [b]) => a.localeCompare(b))) {
      if (recording === undefined || recording === null) continue;
      const out = sanitizer.sanitize(recording);
      sanitizer.assertClean(out);
      const file = path.join(outDir, `live-${safeName(name)}.json`);
      writeJson(file, out);
      written.push(file);
    }
  } else {
    if (!within(outDir, output) || !path.basename(output).startsWith('live-') || !output.endsWith('.json')) {
      throw new Error(`output must be ${outDir}/live-<name>.json`);
    }
    fs.mkdirSync(outDir, { recursive: true });
    const out = sanitizer.sanitize(parsed);
    sanitizer.assertClean(out);
    writeJson(output, out);
    written.push(output);
  }
  return written;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const take = (flag) => {
    const at = args.indexOf(flag);
    if (at === -1) return undefined;
    return args.splice(at, 2)[1];
  };
  const platform = take('--platform');
  const seed = take('--seed');
  const [input, output] = args;
  if (!platform || !input || !output) {
    console.error('usage: node scripts/sanitize-fixture.mjs --platform youtube|x|linkedin <input under spike/raw> <output under tests/fixtures/<platform>/> [--seed N]');
    process.exit(1);
  }
  try {
    const written = sanitizeFile(platform, input, output, { seed: seed ? Number(seed) : 1 });
    console.log(`sanitised ${written.length} recording(s): ${written.join(', ')}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
