import type { Item, Platform } from '@/db/db';

interface Row {
  p: Platform;
  author: string;
  context: string;
  title?: string;
  text: string;
  /** Whole days before the seeding moment. */
  days: number;
  kind: Item['dateKind'];
  image?: true;
}

const DAY_MS = 86_400_000;

// 40 fictional items converted from the sketch sample set (002-result-row-density).
// 10 X, 11 Reddit, 10 YouTube, 9 LinkedIn; 38 saved, 2 posted. Newest first.
const ROWS: Row[] = [
  { p: 'reddit', author: 'u/brightloop', context: 'r/agency', title: 'How we priced retainers for agencies after losing money on hourly', text: 'We moved every client to three retainer tiers anchored on outcomes, not hours. The middle tier does 70% of revenue. Biggest lesson: publish a floor price so small clients self-select out before the sales call.', days: 2, kind: 'saved' },
  { p: 'x', author: 'Mara Quinn', context: '@maraquinn', text: 'Most agency pricing pages hide the number because they are scared of it. Put a starting price on the page. Our qualified leads went up and the tyre-kickers disappeared within a month.', days: 4, kind: 'saved' },
  { p: 'youtube', author: 'Systems in Practice', context: 'Systems in Practice', title: 'Postgres indexes explained in 12 minutes', text: 'B-tree, hash, GIN and BRIN indexes with real query plans. Covers when a partial index beats a full one and why your LIKE query ignores the index you just made.', days: 6, kind: 'saved' },
  { p: 'linkedin', author: 'Dana Whitfield', context: 'Head of Growth, Northwind', text: 'Cold email that got a 31% reply rate: one sentence on why them, one on the result we got for a similar company, one question. No calendar link in the first message.', days: 9, kind: 'saved' },
  { p: 'reddit', author: 'u/sourdough_sam', context: 'r/Breadit', title: 'Finally cracked the open crumb: 78% hydration, cold retard 36 hours', text: 'Stretch and folds every 30 minutes for two hours, then straight into the fridge. The long cold proof did more than any flour change. Photos of crumb in the comments.', days: 11, kind: 'saved', image: true },
  { p: 'x', author: 'Theo Park', context: '@theopark', text: 'React performance checklist I wish I had earlier: measure first with the profiler, then memo the expensive child, then virtualise long lists. Do not sprinkle useMemo everywhere.', days: 13, kind: 'saved' },
  { p: 'youtube', author: 'Kitchen Physics', context: 'Kitchen Physics', title: 'Why your stir fry is soggy (and the fix)', text: 'Overcrowded pans drop below the temperature where water evaporates faster than it leaves the vegetables. Cook in batches and get the wok properly hot.', days: 17, kind: 'saved' },
  { p: 'linkedin', author: 'Priya Raman', context: 'Founder, Tally Studio', text: 'We stopped doing free design pitches. Instead we sell a paid two-week discovery sprint. Clients who pay for discovery convert to full projects at about 80%.', days: 21, kind: 'posted' },
  { p: 'reddit', author: 'u/quietcompile', context: 'r/ExperiencedDevs', title: 'How do you say no to a feature without sounding difficult?', text: 'Top answer: never say no, say what it costs. Put the feature next to the two things it would delay and let the stakeholder choose. Works far better than arguing scope.', days: 25, kind: 'saved' },
  { p: 'x', author: 'Ines Duarte', context: '@inesdesigns', text: 'Typography rule that fixed most of my layouts: limit body text to 65 characters per line and give headings less line-height than body. Everything starts looking intentional.', days: 29, kind: 'saved', image: true },
  { p: 'youtube', author: 'Long Run Club', context: 'Long Run Club', title: 'Zone 2 training: the boring secret to running faster', text: 'Eighty percent of weekly mileage at conversational pace. The talk test is good enough, you do not need a lab. Includes a 12 week beginner plan.', days: 33, kind: 'saved' },
  { p: 'reddit', author: 'u/ledgerlight', context: 'r/smallbusiness', title: 'Raised prices 40% and lost only one client', text: 'Sent a short email with 60 days notice, explained the new scope, offered to lock the old rate for 3 months if they prepaid. Half of them prepaid. Should have done it two years ago.', days: 40, kind: 'saved' },
  { p: 'linkedin', author: 'Marcus Bell', context: 'Engineering Manager, Fieldwork', text: 'Our incident reviews got useful when we banned the word "human error". Every review now has to name the missing guardrail instead. Repeat incidents dropped by half.', days: 46, kind: 'saved' },
  { p: 'x', author: 'Ravi Menon', context: '@ravibuilds', text: 'Chrome extension tip: the offscreen document is where heavy work belongs in MV3. Service workers get killed after 30 seconds idle, offscreen documents do not.', days: 52, kind: 'saved' },
  { p: 'youtube', author: 'Design Notes', context: 'Design Notes', title: 'Building a colour system from one brand colour', text: 'Generate a 12 step scale in OKLCH, pick text and background steps by contrast, then test it in both themes before touching components.', days: 59, kind: 'saved' },
  { p: 'reddit', author: 'u/northbound_pm', context: 'r/ProductManagement', title: 'Template: one-page product brief that engineers actually read', text: 'Problem, who has it, how we know, what success looks like, what we are not doing. That is the whole template. Anything longer goes in an appendix nobody opens.', days: 65, kind: 'saved' },
  { p: 'linkedin', author: 'Elena Sorova', context: 'Partner, Brightside Ventures', text: 'What I look for in a seed pitch: a founder who can explain the problem in one sentence, a customer quote that hurts, and a reason the timing is right now.', days: 73, kind: 'saved' },
  { p: 'x', author: 'Jo Tanaka', context: '@jotanaka', text: 'Kyoto in November: go to Tofukuji at opening time, skip Arashiyama on weekends, and eat at the tiny tofu place behind Nanzenji. Thread with the map pins below.', days: 81, kind: 'saved', image: true },
  { p: 'youtube', author: 'Systems in Practice', context: 'Systems in Practice', title: 'Rate limiting with a token bucket, from scratch', text: 'Implements a token bucket in about 40 lines, then shows how to share it across instances with Redis and what breaks when clocks drift.', days: 89, kind: 'saved' },
  { p: 'reddit', author: 'u/frugal_fern', context: 'r/personalfinance', title: 'The boring index fund setup that finally stuck', text: 'Automatic transfer the day after payday, one global index fund, one bond fund, rebalance once a year on my birthday. I stopped checking the app and my returns improved.', days: 97, kind: 'saved' },
  { p: 'linkedin', author: 'Tomasz Nowak', context: 'Staff Engineer, Parcel Labs', text: 'Search relevance lesson: users do not remember titles, they remember a phrase from the middle. Index the body, weight the title, and show the matching sentence in results.', days: 106, kind: 'saved' },
  { p: 'x', author: 'Ada Okafor', context: '@adaokafor', text: 'Pricing for agencies, part 2: charge for the decision, not the deliverable. A brand strategy that saves a client a failed launch is worth more than 40 logo options.', days: 115, kind: 'saved' },
  { p: 'youtube', author: 'Kitchen Physics', context: 'Kitchen Physics', title: 'The science of a perfect soft-boiled egg', text: 'Six minutes thirty from boiling, straight into ice water. Starting from fridge-cold eggs matters more than egg size.', days: 123, kind: 'saved' },
  { p: 'reddit', author: 'u/typed_tim', context: 'r/typescript', title: 'Zod vs hand-written type guards for API responses', text: 'Zod wins when the API is not yours and changes without notice. Parse at the boundary, fail loudly, and keep the inferred type as the single source of truth.', days: 132, kind: 'posted' },
  { p: 'linkedin', author: 'Grace Liu', context: 'Design Lead, Lumen', text: 'The fastest design review we ever ran: everyone silently writes comments on the screen for ten minutes, then we only discuss the ones that two people wrote.', days: 141, kind: 'saved' },
  { p: 'x', author: 'Sam Ortiz', context: '@samortiz', text: 'Keyboard shortcuts are a feature for your best users. Ship them on day one, show them in the UI, and never require them.', days: 151, kind: 'saved' },
  { p: 'youtube', author: 'Long Run Club', context: 'Long Run Club', title: 'Half marathon taper: what to do in the last two weeks', text: 'Cut volume by 40 then 60 percent, keep a little intensity, sleep more, and do not try new shoes or gels on race day.', days: 160, kind: 'saved' },
  { p: 'reddit', author: 'u/pixel_and_pine', context: 'r/web_design', title: 'Agencies: how do you handle endless revision rounds?', text: 'Two rounds included, each additional round billed at a fixed price written into the proposal. Clients get decisive very quickly once the third round has a number on it.', days: 169, kind: 'saved' },
  { p: 'linkedin', author: 'Owen Hart', context: 'CTO, Ledgerline', text: 'We replaced our microservices with a modular monolith. Deploys went from 40 minutes to 6 and on-call pages dropped 70%. Boring architecture is a feature.', days: 181, kind: 'saved' },
  { p: 'x', author: 'Lena Fischer', context: '@lenafischer', text: 'Indexing 50k documents in the browser is fine. MiniSearch builds in about four seconds and queries in tens of milliseconds. You do not need a server for personal search.', days: 192, kind: 'saved' },
  { p: 'youtube', author: 'Design Notes', context: 'Design Notes', title: 'Dense interfaces that still feel calm', text: 'How tools like spreadsheets and code editors stay readable at high density: strict alignment, one accent colour, and type size differences instead of boxes.', days: 204, kind: 'saved' },
  { p: 'reddit', author: 'u/wanderlight', context: 'r/solotravel', title: 'Lisbon on a budget: what was actually worth it', text: 'Tram 28 at 8am before the crowds, the free walking tour, and lunch menus in Alfama. Skip the rooftop bars, the viewpoints are free and better.', days: 217, kind: 'saved', image: true },
  { p: 'linkedin', author: 'Nadia Karim', context: 'Ops Consultant', text: 'Agency owners: your utilisation target should be about 70%, not 90%. The missing 20% is where sales, hiring and training happen. Price your rate for that.', days: 231, kind: 'saved' },
  { p: 'x', author: 'Chris Vale', context: '@chrisvale', text: 'Embeddings tip: prefix queries but not documents when the model expects it. Forgetting the query prefix quietly drops retrieval quality by a lot.', days: 246, kind: 'saved' },
  { p: 'youtube', author: 'Systems in Practice', context: 'Systems in Practice', title: 'IndexedDB is faster than you think', text: 'Benchmarks reading and writing tens of thousands of rows, why transactions matter, and when to batch writes into chunks.', days: 264, kind: 'saved' },
  { p: 'reddit', author: 'u/calm_kettlebell', context: 'r/fitness', title: 'Simple and Sinister changed my back pain', text: 'Swings and get-ups five days a week, 30 minutes, no extra programming. Six months later my lower back stopped hurting after desk days.', days: 317, kind: 'saved', image: true },
  { p: 'linkedin', author: 'Ben Adeyemi', context: 'Head of Sales, Arbor', text: 'Discovery call question that changed our close rate: "What happens if you do nothing for another six months?" If the answer is "nothing much", walk away politely.', days: 363, kind: 'saved' },
  { p: 'x', author: 'Mia Laurent', context: '@mialaurent', text: 'Fixed-fee web projects for agencies work when you sell a fixed scope, not a fixed outcome. Write down what is out of scope in the same document as the price.', days: 412, kind: 'saved' },
  { p: 'youtube', author: 'Kitchen Physics', context: 'Kitchen Physics', title: 'Cast iron seasoning myths, tested', text: 'Soap is fine, flaxseed oil flakes, and the best seasoning is just cooking in it a lot. Tested over three months on identical pans.', days: 515, kind: 'saved' },
  { p: 'reddit', author: 'u/oldthread', context: 'r/Entrepreneur', title: 'The pricing conversation that saved my consultancy', text: 'A mentor told me to stop quoting days and start quoting a number for the problem. Same work, 2.5x the fee, and clients respected it more.', days: 710, kind: 'saved' },
];

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function duration(id: string): string {
  const h = hash(id);
  return `${4 + (h % 18)}:${String(h % 60).padStart(2, '0')}`;
}

function thumbnail(id: string): string {
  return `/demo-thumbs/thumb-${(hash(id) % 6) + 1}.svg`;
}

/** Builds the standard 40-item sample library relative to `now` (epoch ms). */
export function buildStandardLibrary(now: number): Item[] {
  return ROWS.map((row, index) => {
    const id = `${row.p}:demo-${String(index + 1).padStart(2, '0')}`;
    const item: Item = {
      id,
      platform: row.p,
      author: row.author,
      context: row.context,
      text: row.text,
      url: `/app.html#/sample/${encodeURIComponent(id)}`,
      dateKind: row.kind,
      sortDate: now - row.days * DAY_MS,
      isDemo: 1,
    };
    if (row.title) item.title = row.title;
    if (row.p === 'youtube') {
      item.media = { kind: 'video', thumbnail: thumbnail(id), duration: duration(id) };
    } else if (row.image) {
      item.media = { kind: 'image', thumbnail: thumbnail(id) };
    }
    return item;
  });
}
