// Shared with sketch 001: sample items, search, highlighting and thumbnails.
const TODAY = new Date('2026-10-31T12:00:00');
const PL = { x: 'X', reddit: 'Reddit', youtube: 'YouTube', linkedin: 'LinkedIn' };
const ITEMS = [
  { p:'reddit', author:'u/brightloop', ctx:'r/agency', title:'How we priced retainers for agencies after losing money on hourly', text:'We moved every client to three retainer tiers anchored on outcomes, not hours. The middle tier does 70% of revenue. Biggest lesson: publish a floor price so small clients self-select out before the sales call.', date:'2026-10-29', kind:'saved', url:'reddit.com/r/agency/comments/1h8k2' },
  { p:'x', author:'Mara Quinn', ctx:'@maraquinn', title:'', text:'Most agency pricing pages hide the number because they are scared of it. Put a starting price on the page. Our qualified leads went up and the tyre-kickers disappeared within a month.', date:'2026-10-27', kind:'saved', url:'x.com/maraquinn/status/18822' },
  { p:'youtube', author:'Systems in Practice', ctx:'Systems in Practice', title:'Postgres indexes explained in 12 minutes', text:'B-tree, hash, GIN and BRIN indexes with real query plans. Covers when a partial index beats a full one and why your LIKE query ignores the index you just made.', date:'2026-10-25', kind:'saved', url:'youtube.com/watch?v=pg12min' },
  { p:'linkedin', author:'Dana Whitfield', ctx:'Head of Growth, Northwind', title:'', text:'Cold email that got a 31% reply rate: one sentence on why them, one on the result we got for a similar company, one question. No calendar link in the first message.', date:'2026-10-22', kind:'saved', url:'linkedin.com/posts/danawhitfield_cold-email' },
  { p:'reddit', author:'u/sourdough_sam', ctx:'r/Breadit', title:'Finally cracked the open crumb: 78% hydration, cold retard 36 hours', text:'Stretch and folds every 30 minutes for two hours, then straight into the fridge. The long cold proof did more than any flour change. Photos of crumb in the comments.', date:'2026-10-20', kind:'saved', url:'reddit.com/r/Breadit/comments/9fz1' },
  { p:'x', author:'Theo Park', ctx:'@theopark', title:'', text:'React performance checklist I wish I had earlier: measure first with the profiler, then memo the expensive child, then virtualise long lists. Do not sprinkle useMemo everywhere.', date:'2026-10-18', kind:'saved', url:'x.com/theopark/status/18790' },
  { p:'youtube', author:'Kitchen Physics', ctx:'Kitchen Physics', title:'Why your stir fry is soggy (and the fix)', text:'Overcrowded pans drop below the temperature where water evaporates faster than it leaves the vegetables. Cook in batches and get the wok properly hot.', date:'2026-10-14', kind:'saved', url:'youtube.com/watch?v=stirfry' },
  { p:'linkedin', author:'Priya Raman', ctx:'Founder, Tally Studio', title:'', text:'We stopped doing free design pitches. Instead we sell a paid two-week discovery sprint. Clients who pay for discovery convert to full projects at about 80%.', date:'2026-10-10', kind:'posted', url:'linkedin.com/posts/priyaraman_discovery' },
  { p:'reddit', author:'u/quietcompile', ctx:'r/ExperiencedDevs', title:'How do you say no to a feature without sounding difficult?', text:'Top answer: never say no, say what it costs. Put the feature next to the two things it would delay and let the stakeholder choose. Works far better than arguing scope.', date:'2026-10-06', kind:'saved', url:'reddit.com/r/ExperiencedDevs/comments/7xq' },
  { p:'x', author:'Ines Duarte', ctx:'@inesdesigns', title:'', text:'Typography rule that fixed most of my layouts: limit body text to 65 characters per line and give headings less line-height than body. Everything starts looking intentional.', date:'2026-10-02', kind:'saved', url:'x.com/inesdesigns/status/18711' },
  { p:'youtube', author:'Long Run Club', ctx:'Long Run Club', title:'Zone 2 training: the boring secret to running faster', text:'Eighty percent of weekly mileage at conversational pace. The talk test is good enough, you do not need a lab. Includes a 12 week beginner plan.', date:'2026-09-28', kind:'saved', url:'youtube.com/watch?v=zone2' },
  { p:'reddit', author:'u/ledgerlight', ctx:'r/smallbusiness', title:'Raised prices 40% and lost only one client', text:'Sent a short email with 60 days notice, explained the new scope, offered to lock the old rate for 3 months if they prepaid. Half of them prepaid. Should have done it two years ago.', date:'2026-09-21', kind:'saved', url:'reddit.com/r/smallbusiness/comments/5kd' },
  { p:'linkedin', author:'Marcus Bell', ctx:'Engineering Manager, Fieldwork', title:'', text:'Our incident reviews got useful when we banned the word "human error". Every review now has to name the missing guardrail instead. Repeat incidents dropped by half.', date:'2026-09-15', kind:'saved', url:'linkedin.com/posts/marcusbell_incidents' },
  { p:'x', author:'Ravi Menon', ctx:'@ravibuilds', title:'', text:'Chrome extension tip: the offscreen document is where heavy work belongs in MV3. Service workers get killed after 30 seconds idle, offscreen documents do not.', date:'2026-09-09', kind:'saved', url:'x.com/ravibuilds/status/18630' },
  { p:'youtube', author:'Design Notes', ctx:'Design Notes', title:'Building a colour system from one brand colour', text:'Generate a 12 step scale in OKLCH, pick text and background steps by contrast, then test it in both themes before touching components.', date:'2026-09-02', kind:'saved', url:'youtube.com/watch?v=oklch' },
  { p:'reddit', author:'u/northbound_pm', ctx:'r/ProductManagement', title:'Template: one-page product brief that engineers actually read', text:'Problem, who has it, how we know, what success looks like, what we are not doing. That is the whole template. Anything longer goes in an appendix nobody opens.', date:'2026-08-27', kind:'saved', url:'reddit.com/r/ProductManagement/comments/3mm' },
  { p:'linkedin', author:'Elena Sorova', ctx:'Partner, Brightside Ventures', title:'', text:'What I look for in a seed pitch: a founder who can explain the problem in one sentence, a customer quote that hurts, and a reason the timing is right now.', date:'2026-08-19', kind:'saved', url:'linkedin.com/posts/elenasorova_seed' },
  { p:'x', author:'Jo Tanaka', ctx:'@jotanaka', title:'', text:'Kyoto in November: go to Tofukuji at opening time, skip Arashiyama on weekends, and eat at the tiny tofu place behind Nanzenji. Thread with the map pins below.', date:'2026-08-11', kind:'saved', url:'x.com/jotanaka/status/18501' },
  { p:'youtube', author:'Systems in Practice', ctx:'Systems in Practice', title:'Rate limiting with a token bucket, from scratch', text:'Implements a token bucket in about 40 lines, then shows how to share it across instances with Redis and what breaks when clocks drift.', date:'2026-08-03', kind:'saved', url:'youtube.com/watch?v=tokenbucket' },
  { p:'reddit', author:'u/frugal_fern', ctx:'r/personalfinance', title:'The boring index fund setup that finally stuck', text:'Automatic transfer the day after payday, one global index fund, one bond fund, rebalance once a year on my birthday. I stopped checking the app and my returns improved.', date:'2026-07-26', kind:'saved', url:'reddit.com/r/personalfinance/comments/2pp' },
  { p:'linkedin', author:'Tomasz Nowak', ctx:'Staff Engineer, Parcel Labs', title:'', text:'Search relevance lesson: users do not remember titles, they remember a phrase from the middle. Index the body, weight the title, and show the matching sentence in results.', date:'2026-07-17', kind:'saved', url:'linkedin.com/posts/tomasznowak_search' },
  { p:'x', author:'Ada Okafor', ctx:'@adaokafor', title:'', text:'Pricing for agencies, part 2: charge for the decision, not the deliverable. A brand strategy that saves a client a failed launch is worth more than 40 logo options.', date:'2026-07-08', kind:'saved', url:'x.com/adaokafor/status/18399' },
  { p:'youtube', author:'Kitchen Physics', ctx:'Kitchen Physics', title:'The science of a perfect soft-boiled egg', text:'Six minutes thirty from boiling, straight into ice water. Starting from fridge-cold eggs matters more than egg size.', date:'2026-06-30', kind:'saved', url:'youtube.com/watch?v=softegg' },
  { p:'reddit', author:'u/typed_tim', ctx:'r/typescript', title:'Zod vs hand-written type guards for API responses', text:'Zod wins when the API is not yours and changes without notice. Parse at the boundary, fail loudly, and keep the inferred type as the single source of truth.', date:'2026-06-21', kind:'posted', url:'reddit.com/r/typescript/comments/1zz' },
  { p:'linkedin', author:'Grace Liu', ctx:'Design Lead, Lumen', title:'', text:'The fastest design review we ever ran: everyone silently writes comments on the screen for ten minutes, then we only discuss the ones that two people wrote.', date:'2026-06-12', kind:'saved', url:'linkedin.com/posts/graceliu_review' },
  { p:'x', author:'Sam Ortiz', ctx:'@samortiz', title:'', text:'Keyboard shortcuts are a feature for your best users. Ship them on day one, show them in the UI, and never require them.', date:'2026-06-02', kind:'saved', url:'x.com/samortiz/status/18280' },
  { p:'youtube', author:'Long Run Club', ctx:'Long Run Club', title:'Half marathon taper: what to do in the last two weeks', text:'Cut volume by 40 then 60 percent, keep a little intensity, sleep more, and do not try new shoes or gels on race day.', date:'2026-05-24', kind:'saved', url:'youtube.com/watch?v=taper' },
  { p:'reddit', author:'u/pixel_and_pine', ctx:'r/web_design', title:'Agencies: how do you handle endless revision rounds?', text:'Two rounds included, each additional round billed at a fixed price written into the proposal. Clients get decisive very quickly once the third round has a number on it.', date:'2026-05-15', kind:'saved', url:'reddit.com/r/web_design/comments/8vv' },
  { p:'linkedin', author:'Owen Hart', ctx:'CTO, Ledgerline', title:'', text:'We replaced our microservices with a modular monolith. Deploys went from 40 minutes to 6 and on-call pages dropped 70%. Boring architecture is a feature.', date:'2026-05-03', kind:'saved', url:'linkedin.com/posts/owenhart_monolith' },
  { p:'x', author:'Lena Fischer', ctx:'@lenafischer', title:'', text:'Indexing 50k documents in the browser is fine. MiniSearch builds in about four seconds and queries in tens of milliseconds. You do not need a server for personal search.', date:'2026-04-22', kind:'saved', url:'x.com/lenafischer/status/18120' },
  { p:'youtube', author:'Design Notes', ctx:'Design Notes', title:'Dense interfaces that still feel calm', text:'How tools like spreadsheets and code editors stay readable at high density: strict alignment, one accent colour, and type size differences instead of boxes.', date:'2026-04-10', kind:'saved', url:'youtube.com/watch?v=dense' },
  { p:'reddit', author:'u/wanderlight', ctx:'r/solotravel', title:'Lisbon on a budget: what was actually worth it', text:'Tram 28 at 8am before the crowds, the free walking tour, and lunch menus in Alfama. Skip the rooftop bars, the viewpoints are free and better.', date:'2026-03-28', kind:'saved', url:'reddit.com/r/solotravel/comments/6tt' },
  { p:'linkedin', author:'Nadia Karim', ctx:'Ops Consultant', title:'', text:'Agency owners: your utilisation target should be about 70%, not 90%. The missing 20% is where sales, hiring and training happen. Price your rate for that.', date:'2026-03-14', kind:'saved', url:'linkedin.com/posts/nadiakarim_utilisation' },
  { p:'x', author:'Chris Vale', ctx:'@chrisvale', title:'', text:'Embeddings tip: prefix queries but not documents when the model expects it. Forgetting the query prefix quietly drops retrieval quality by a lot.', date:'2026-02-27', kind:'saved', url:'x.com/chrisvale/status/17990' },
  { p:'youtube', author:'Systems in Practice', ctx:'Systems in Practice', title:'IndexedDB is faster than you think', text:'Benchmarks reading and writing tens of thousands of rows, why transactions matter, and when to batch writes into chunks.', date:'2026-02-09', kind:'saved', url:'youtube.com/watch?v=idb' },
  { p:'reddit', author:'u/calm_kettlebell', ctx:'r/fitness', title:'Simple and Sinister changed my back pain', text:'Swings and get-ups five days a week, 30 minutes, no extra programming. Six months later my lower back stopped hurting after desk days.', date:'2025-12-18', kind:'saved', url:'reddit.com/r/fitness/comments/4kk' },
  { p:'linkedin', author:'Ben Adeyemi', ctx:'Head of Sales, Arbor', title:'', text:'Discovery call question that changed our close rate: "What happens if you do nothing for another six months?" If the answer is "nothing much", walk away politely.', date:'2025-11-02', kind:'saved', url:'linkedin.com/posts/benadeyemi_discovery' },
  { p:'x', author:'Mia Laurent', ctx:'@mialaurent', title:'', text:'Fixed-fee web projects for agencies work when you sell a fixed scope, not a fixed outcome. Write down what is out of scope in the same document as the price.', date:'2025-09-14', kind:'saved', url:'x.com/mialaurent/status/17550' },
  { p:'youtube', author:'Kitchen Physics', ctx:'Kitchen Physics', title:'Cast iron seasoning myths, tested', text:'Soap is fine, flaxseed oil flakes, and the best seasoning is just cooking in it a lot. Tested over three months on identical pans.', date:'2025-06-03', kind:'saved', url:'youtube.com/watch?v=castiron' },
  { p:'reddit', author:'u/oldthread', ctx:'r/Entrepreneur', title:'The pricing conversation that saved my consultancy', text:'A mentor told me to stop quoting days and start quoting a number for the problem. Same work, 2.5x the fee, and clients respected it more.', date:'2024-11-20', kind:'saved', url:'reddit.com/r/Entrepreneur/comments/0aa' },
];

const esc = s => s.replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
const WORD = /[\p{L}\p{N}']+/gu;

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
  return d[a.length][b.length];
}

// Rough English stemming so "agencies" finds "agency" and "pricing" finds "priced"
const stem = w => w.replace(/(ies|y)$/, 'i').replace(/(ing|ed|es|s|e)$/, '');

function search(q) {
  const toks = q.toLowerCase().match(WORD) || [];
  const byDate = [...ITEMS].sort((a, b) => b.date.localeCompare(a.date));
  if (!toks.length) return byDate.map(it => ({ it, hits: new Set() }));
  const W = { title: 3, author: 2, ctx: 2, text: 1 };
  const out = [];
  for (const it of byDate) {
    let score = 0, ok = true; const hits = new Set();
    for (const t of toks) {
      let best = 0;
      for (const f in W) for (const w of (it[f].toLowerCase().match(WORD) || [])) {
        let s = 0;
        if (w.startsWith(t)) s = 1; else if (t.length >= 4 && stem(w).startsWith(stem(t))) s = .9; else if (t.length >= 3 && w.includes(t)) s = .7; else if (t.length >= 4 && lev(w, t) <= 1) s = .5;
        if (s) { hits.add(w); best = Math.max(best, s * W[f]); }
      }
      if (!best) { ok = false; break; }
      score += best;
    }
    if (ok) out.push({ it, hits, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

function hl(str, hits) {
  if (!hits.size) return esc(str);
  return str.split(/([\p{L}\p{N}']+)/u).map(p => hits.has(p.toLowerCase()) ? `<mark>${esc(p)}</mark>` : esc(p)).join('');
}
function snippet(text, hits, max) {
  let start = 0;
  if (hits.size) {
    const m = [...text.matchAll(WORD)].find(m => hits.has(m[0].toLowerCase()));
    if (m && m.index > max * .4) { start = text.lastIndexOf(' ', m.index - 40) + 1; }
  }
  let s = text.slice(start);
  return (start ? '…' : '') + s;
}
function rel(d) {
  const days = Math.round((TODAY - new Date(d + 'T12:00:00')) / 864e5);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return new Date(d).toLocaleDateString('en', { month: 'short', year: 'numeric' });
}
const when = it => `${it.kind === 'saved' ? 'Saved' : 'Posted'} ${rel(it.date)}`;
const headline = (it, hits) => it.title ? hl(it.title, hits) : '';

const IMAGE_POSTS = new Set(['reddit.com/r/Breadit/comments/9fz1', 'x.com/jotanaka/status/18501', 'x.com/inesdesigns/status/18711', 'reddit.com/r/solotravel/comments/6tt', 'reddit.com/r/fitness/comments/4kk']);
function thumb(it) {
  const video = it.p === 'youtube';
  if (!video && !IMAGE_POSTS.has(it.url)) return '';
  let h = 0; for (const c of it.url) h = (h * 31 + c.charCodeAt(0)) % 360;
  const dur = `${4 + h % 18}:${String(h % 60).padStart(2, '0')}`;
  return `<div class="thumb" role="img" aria-label="${video ? 'Video thumbnail' : 'Post image'}" style="background:linear-gradient(135deg,hsl(${h} 32% 62%),hsl(${(h + 50) % 360} 38% 34%))">${video ? `<span class="play"></span><span class="dur">${dur}</span>` : ''}</div>`;
}
