import type { Item, Platform } from '@/db/db';

/** A word that appears in exactly two generated items (one with a one-letter typo): a rare-term query. */
export const RARE_WORD = 'zephyrwick';
/** The rare word spelled with a one-letter typo, in a second item. */
export const RARE_TYPO = 'zephyrwik';
/** A made-up string that never occurs in any generated item. */
export const NONSENSE_WORD = 'qzxvjkw';

const DAY_MS = 86_400_000;

// 300+ ordinary words, so a single word matches a modest slice of the library, never everything.
const WORDS = `
agency pricing retainer budget invoice client proposal scope deadline roadmap sprint backlog standup retro launch
feature release rollback deploy pipeline cluster database index query schema migration cache latency throughput
queue worker thread process memory cursor buffer stream socket packet protocol gateway router proxy firewall token
session cookie header payload endpoint webhook contract vendor supplier tender quote estimate margin revenue profit
churn funnel cohort retention onboarding checkout cart coupon discount bundle tier plan seat license audit policy
compliance privacy consent archive backup restore snapshot replica shard partition cluster ledger receipt refund
payroll hiring interview resume mentor coaching feedback review calibration promotion offsite workshop keynote panel
podcast webinar newsletter headline caption thumbnail storyboard script camera lens aperture shutter tripod lighting
studio microphone mixer playlist chorus melody rhythm guitar piano violin drummer vinyl cassette concert festival
garden compost seedling orchard greenhouse trellis mulch pruning harvest pottery kiln glaze loom thread needle fabric
sourdough yeast crumb flour oven skillet marinade broth simmer braise ferment pickle spice saffron cardamom cumin
mountain glacier canyon meadow forest river harbor lagoon island desert volcano trail summit compass backpack tent
bicycle cassette derailleur saddle pedal helmet marathon sprint stretch posture squat deadlift kettlebell rowing
telescope orbit nebula comet asteroid eclipse equinox solstice tide monsoon drought blizzard thunder rainbow breeze
museum gallery canvas sculpture mural poster typeface kerning grid palette contrast gradient shadow texture pattern
notebook journal pencil eraser stapler binder folder drawer cabinet shelf lantern candle blanket pillow curtain
tutorial walkthrough checklist template playbook cheatsheet glossary handbook manual primer overview summary digest
simple careful curious steady sudden gentle rigid fragile robust modular portable durable elastic frugal ambitious
quiet bright hollow narrow gradual vivid blunt candid honest patient stubborn playful thorough practical radical
build ship measure learn iterate refine sketch prototype debug profile benchmark optimize refactor document announce
negotiate persuade convince delegate prioritize schedule forecast reconcile summarize translate transcribe publish
`.split(/\s+/).filter(Boolean);

export const VOCABULARY: string[] = [...new Set(WORDS)];

const FIRST = ['Ada', 'Bruno', 'Cleo', 'Dmitri', 'Esme', 'Farid', 'Greta', 'Hugo', 'Iris', 'Jonas', 'Kira', 'Leon',
  'Mina', 'Nico', 'Odette', 'Pavel', 'Quinn', 'Rosa', 'Soren', 'Tilda', 'Uma', 'Viktor', 'Wren', 'Xavi', 'Yara', 'Zane'];
const LAST = ['Alder', 'Bellamy', 'Cortez', 'Dunmore', 'Everhart', 'Fairbairn', 'Garrick', 'Holloway', 'Ibarra',
  'Jessop', 'Kowalczyk', 'Lindqvist', 'Marchetti', 'Nakamura', 'Okonkwo', 'Pembroke', 'Quillfeather', 'Rasmussen',
  'Sandoval', 'Thackeray', 'Underhill', 'Vasquez', 'Whitlock', 'Yamada', 'Zielinski'];
const SUBREDDITS = ['r/agencylife', 'r/shipit', 'r/dataplumbing', 'r/gardenwalls', 'r/slowcooking', 'r/trailnotes',
  'r/pixelcraft', 'r/launchpad', 'r/fieldrecording', 'r/quietcode', 'r/ledgerchat', 'r/bikeshed', 'r/loomandthread',
  'r/nightsky', 'r/deskupgrades', 'r/coldbrew'];
const CHANNELS = ['Workshop Hours', 'Pipeline Notes', 'Harbor Kitchen', 'Trail Ledger', 'Grid and Type', 'Quiet Sprint',
  'Field Recordings', 'Slow Ferment', 'Loop Studio', 'Compass Club', 'Night Shift Dev', 'Paper Planes'];
const ROLES = ['Head of Growth', 'Staff Engineer', 'Design Lead', 'Founder', 'Operations Manager', 'Product Director',
  'Partner', 'Consultant', 'Community Lead', 'Research Scientist'];
const COMPANIES = ['Northwind', 'Fieldwork', 'Brightside', 'Arbor', 'Lumen', 'Parcel Labs', 'Tally Studio', 'Ledgerline'];

// Deterministic PRNG (mulberry32). The generator never touches an unseeded random source.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Indexes of the fixed edge items (UI-SPEC Demo Data Contract).
const EDGE = {
  longPost: 3,
  longHandle: 7,
  unbroken: 11,
  accented: 15,
  emoji: 19,
  comment: 23,
  longTitle: 27,
  rareA: 31,
  rareB: 35,
} as const;

function titleCase(words: string[]): string {
  const [first = '', ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(' ');
}

/**
 * Yields `count` fictional items one at a time, the same ones for the same `seed` and `now`,
 * so a caller can generate in slices and yield to the event loop between them.
 */
export function* iterateLibrary(count: number, now: number, seed = 20261031): Generator<Item, void> {
  const rand = mulberry32(seed);
  const int = (n: number) => Math.floor(rand() * n);
  const pick = <T>(list: readonly T[]): T => list[int(list.length)] as T;
  const word = () => pick(VOCABULARY);
  const words = (n: number) => Array.from({ length: n }, word);
  const sentence = () => `${titleCase(words(7 + int(8)))}.`;
  const body = () => Array.from({ length: 1 + int(3) }, sentence).join(' ');
  const person = () => `${pick(FIRST)} ${pick(LAST)}`;
  const handle = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '_');

  for (let index = 0; index < count; index++) {
    const roll = rand();
    const platform: Platform = roll < 0.3 ? 'x' : roll < 0.58 ? 'reddit' : roll < 0.8 ? 'youtube' : 'linkedin';
    const id = `${platform}:demo-g${String(index + 1).padStart(5, '0')}`;
    const name = person();
    const item: Item = {
      id,
      platform,
      author: name,
      text: body(),
      url: `/app.html#/sample/${encodeURIComponent(id)}`,
      dateKind: rand() < 0.93 ? 'saved' : 'posted',
      sortDate: now - Math.floor((2 + rand() * 728) * DAY_MS),
      isDemo: 1,
    };
    const thumb = `/demo-thumbs/thumb-${1 + int(6)}.svg`;
    if (platform === 'x') {
      item.context = `@${handle(name)}`;
    } else if (platform === 'reddit') {
      item.author = `u/${handle(name)}`;
      item.context = pick(SUBREDDITS);
      if (rand() < 0.7) item.title = `${titleCase(words(5 + int(6)))}?`;
    } else if (platform === 'youtube') {
      const channel = pick(CHANNELS);
      item.author = channel;
      item.context = channel;
      item.title = titleCase(words(4 + int(6)));
      item.media = { kind: 'video', thumbnail: thumb, duration: `${3 + int(40)}:${String(int(60)).padStart(2, '0')}` };
    } else {
      item.context = `${pick(ROLES)}, ${pick(COMPANIES)}`;
    }
    if (platform !== 'youtube' && rand() < 0.06) item.media = { kind: 'image', thumbnail: thumb };

    // Fixed edge content for visual and search tests; the PRNG stream above is unaffected.
    switch (index) {
      case EDGE.longPost:
        item.text = `${item.text} `.repeat(Math.ceil(2_000 / (item.text.length + 1))).slice(0, 2_000);
        break;
      case EDGE.longHandle:
        item.context = `@${'long_handle_'.repeat(8)}`.slice(0, 80);
        break;
      case EDGE.unbroken:
        item.text = 'abcdefghij'.repeat(20);
        break;
      case EDGE.accented:
        item.author = 'Zoë Müller';
        break;
      case EDGE.emoji:
        item.text = `Shipped it today 🚀 ${item.text}`;
        break;
      case EDGE.comment:
        item.platform = 'reddit';
        item.id = `reddit:demo-g${String(index + 1).padStart(5, '0')}`;
        item.url = `/app.html#/sample/${encodeURIComponent(item.id)}`;
        item.author = `u/${handle(name)}`;
        item.context = pick(SUBREDDITS);
        delete item.title;
        delete item.media;
        break;
      case EDGE.longTitle:
        item.platform = 'youtube';
        item.id = `youtube:demo-g${String(index + 1).padStart(5, '0')}`;
        item.url = `/app.html#/sample/${encodeURIComponent(item.id)}`;
        item.author = pick(CHANNELS);
        item.context = item.author;
        item.title = titleCase(words(24));
        item.media = { kind: 'video', thumbnail: thumb, duration: '18:42' };
        break;
      case EDGE.rareA:
        item.text = `${item.text} Notes from the ${RARE_WORD} session.`;
        break;
      case EDGE.rareB:
        item.text = `${item.text} Notes from the ${RARE_TYPO} session.`;
        break;
    }
    yield item;
  }
}

/** Builds `count` items in one go: the 10,000-item speed test library and 50,000-item benchmarks. */
export function generateLibrary(count: number, now: number, seed = 20261031): Item[] {
  return Array.from(iterateLibrary(count, now, seed));
}
