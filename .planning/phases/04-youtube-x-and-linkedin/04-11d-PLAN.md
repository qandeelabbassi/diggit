---
phase: 04-youtube-x-and-linkedin
plan: 11d
type: execute
wave: 10
depends_on: ["04-11c"]
files_modified:
  - src/connectors/x/index.ts
  - src/sync/capture-session.ts
  - e2e/fake-x-server.ts
  - e2e/x.spec.ts
  - tests/x-connector.test.ts
  - src/connectors/linkedin/index.ts
  - src/connectors/youtube/index.ts
  - tests/linkedin-connector.test.ts
  - tests/youtube-connector.test.ts
autonomous: true
requirements: [CONN-02, CONN-04, CONN-05]

estimate:
  tokens: 60000
  raw_tokens: 60000
  tasks: 2
  confidence: low

must_haves:
  truths:
    - "The X account line shows the @handle from the side-nav account switcher, else from the profile link (a[data-testid=\"AppTabBar_Profile_Link\"]); reserved routes and invalid handles fall back to 'X account'; the capture window is 600px wide so X renders its side navigation (the fake X e2e shows '@diggit_fake' through the profile link)"
    - "The LinkedIn reader also tries the photo inside the Me menu, and the YouTube reader falls back to the playlist sidebar's video owner; any name that cannot be read keeps the fixed 'LinkedIn account' / 'YouTube account' fallback (04-11e lists unconfirmed names as open issues after the live check)"
    - "Every account label is validated before display: X by HANDLE_READ, LinkedIn by NAME_READ, YouTube by a 1-100 character rule with no control or format characters"
  artifacts:
    - path: src/connectors/x/index.ts
      provides: "xAccountExtract with the profile-link fallback"
      contains: "AppTabBar_Profile_Link"
    - path: src/connectors/youtube/index.ts
      provides: "YouTube account fallback from the sidebar video owner"
      contains: "videoOwnerRenderer"
    - path: src/sync/capture-session.ts
      provides: "600x720 capture window, 6 s account wait"
      contains: "width: 600"
  key_links:
    - from: src/connectors/x/index.ts xAccountExtract
      to: src/sync/capture-session.ts account read in open()
      via: "executeScript ISOLATED within ACCOUNT_WAIT_CAP_MS, validated by HANDLE_READ"
      pattern: "AppTabBar_Profile_Link"
  prohibitions:
    - "Never write to any platform"
    - "Never forge X headers or call X's Bookmarks endpoint directly"
    - "Only the single \"Show more results\" button may be clicked on LinkedIn"
    - "No edits under src/connectors/reddit/"
    - "Raw recordings never committed"
    - "No off-system styling (shadcn tokens only)"
---

<objective>
Read account names on X, LinkedIn and YouTube from every source the page offers. Widen the capture window so X renders its side navigation. Keep the fixed fallback labels when a name cannot be read.

Purpose: CONN-02, CONN-04 and CONN-05 rows show the account name (04-CONTEXT "each row shows the account name"). This implements user replan item 5 ("account-name fallbacks: fix selectors where possible, otherwise keep fallback labels as open issues"). The 04-10 live run fell back on all three platforms: X read the handle 1 of 4 times in the 480px window, and LinkedIn and YouTube were not read. 04-11e records the live result and any remaining open issue.
Split from the former 04-11d (checker revision 1: 16 files); the consent copy, privacy notes, report and live check moved to 04-11e.
Output: account readers with tests, the 600px capture window, and the fake X profile link with its e2e case.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md
</context>

<tasks>

<task type="tracer">
  <name>Task 1 (tracer): X @handle read end to end from the profile link in a 600px capture window</name>
  <files>src/connectors/x/index.ts, src/sync/capture-session.ts, e2e/fake-x-server.ts, e2e/x.spec.ts, tests/x-connector.test.ts</files>
  <read_first>.planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md (S2 account lines), src/connectors/x/index.ts (xAccountExtract, HANDLE_READ, FALLBACK_ACCOUNT), src/sync/capture-session.ts (WINDOW_SIZE, ACCOUNT_WAIT_CAP_MS, the account read in open()), e2e/fake-x-server.ts (page markup), e2e/x.spec.ts</read_first>
  <action>x/index.ts, xAccountExtract (stays self-contained):
- Keep the SideNav_AccountSwitcher_Button read first.
- If it finds no handle, read the href of a[data-testid="AppTabBar_Profile_Link"] and take its first path segment.
- Reject the reserved routes home, explore, notifications, messages, i, settings, search, compose, bookmarks and history, and anything outside 1-15 characters of [A-Za-z0-9_]. Otherwise return the segment with a leading @.
- The connector's HANDLE_READ check stays the final gate, and a failed read stays 'X account'.

capture-session.ts:
- WINDOW_SIZE width becomes 600 (height 720). Below 500px X serves its narrow layout without side navigation; the 04-10 S2 run read the handle only 1 of 4 times at 480px.
- ACCOUNT_WAIT_CAP_MS becomes 6_000. The read still exits as soon as a name is found.

fake-x-server.ts: add an accountNav option.
- 'profile-link' (default): renders a[data-testid="AppTabBar_Profile_Link"] with href /diggit_fake.
- 'switcher': renders the SideNav switcher with @diggit_fake.
- 'none': renders neither.

x.spec.ts: add 'the X row shows the @handle read from the profile link'.
- Default fake: the row contains "@diggit_fake".
- accountNav 'none': the row contains "X account".

tests/x-connector.test.ts:
- the switcher wins over the profile link
- the profile-link fallback works
- /home and /i are rejected
- a 16-character handle is rejected</action>
  <verify>
    <automated>pnpm exec vitest run tests/x-connector.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "AppTabBar_Profile_Link" src/connectors/x/index.ts returns >= 1 and grep -c "AppTabBar_Profile_Link" e2e/fake-x-server.ts returns >= 1 (baseline at HEAD: 0 each)
    - grep -c "width: 600" src/sync/capture-session.ts returns 1 (baseline 0)
    - grep -c "@diggit_fake" e2e/x.spec.ts returns >= 1 (baseline 0)
    - pnpm exec playwright test e2e/x.spec.ts passes
  </acceptance_criteria>
  <done>The X row shows the real @handle from the fake page through the profile-link fallback, and a page without one shows "X account".</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: LinkedIn and YouTube account readers try more sources, validated, with fixed fallbacks</name>
  <files>src/connectors/linkedin/index.ts, src/connectors/youtube/index.ts, tests/linkedin-connector.test.ts, tests/youtube-connector.test.ts</files>
  <read_first>.planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md (S1 initialDataKeys, S3 account line), src/connectors/linkedin/index.ts (linkedinAccountExtract, NAME_READ), src/connectors/youtube/index.ts (account from header ownerText), src/connectors/youtube/schema.ts (findText), tests/linkedin-connector.test.ts, tests/youtube-connector.test.ts</read_first>
  <behavior>
    - LinkedIn: with neither img.global-nav__me-photo nor .global-nav__me .t-12 present, but an img with alt "Sample Member" inside .global-nav__me, the account is "Sample Member". A name containing a control character falls back to 'LinkedIn account'.
    - YouTube: header ownerText wins when present. With no header owner and a synthetic initialData.sidebar holding a videoOwnerRenderer titled "Sample Owner", the account is "Sample Owner". An empty, 101-character or control-character name falls back to 'YouTube account'.
  </behavior>
  <action>Write the behaviour tests first and confirm they fail.

linkedin/index.ts, linkedinAccountExtract: after the two existing selectors, also try the alt of any img inside .global-nav__me, with the same trimming. NAME_READ stays the gate.

youtube/index.ts:
- When header ownerText is empty, find the first videoOwnerRenderer under initialData.sidebar and use findText on its title. S1's initialDataKeys include sidebar, and the Watch Later and Liked sidebars name the playlist owner, the signed-in user.
- Trim the result. Accept 1-100 characters with no control or format characters, otherwise 'YouTube account'.

Test data is synthetic and built in the test files; no live data.</action>
  <verify>
    <automated>pnpm exec vitest run tests/linkedin-connector.test.ts tests/youtube-connector.test.ts && pnpm check</automated>
    <fails_when>non-zero exit or "failed" in the vitest summary</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "videoOwnerRenderer" src/connectors/youtube/index.ts returns >= 1 (baseline at HEAD: 0)
    - grep -c "videoOwnerRenderer" tests/youtube-connector.test.ts returns >= 1 (baseline 0)
    - grep -c ".global-nav__me img" src/connectors/linkedin/index.ts returns 1 (baseline 0)
    - pnpm exec vitest run tests/linkedin-connector.test.ts tests/youtube-connector.test.ts passes
  </acceptance_criteria>
  <done>LinkedIn and YouTube read the account name from each source their pages offer, and anything unreadable or malformed stays on the fixed fallback label.</done>
</task>

</tasks>

## Artifacts this phase produces
- `xAccountExtract` profile-link fallback (`src/connectors/x/index.ts`); capture window 600x720 and a 6 s account wait (`src/sync/capture-session.ts`)
- LinkedIn Me-menu photo candidate; YouTube sidebar-owner fallback with name validation
- Fake X `accountNav` option and the "@diggit_fake" e2e case

<threat_model>
## Trust Boundaries
| Boundary | Description |
|----------|-------------|
| platform page DOM → account label | page text becomes a label shown in the extension UI |

## STRIDE Threat Register
| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-04-40 | Tampering (hostile account label) | xAccountExtract, linkedinAccountExtract, YouTube account | low | mitigate | HANDLE_READ (X), NAME_READ (LinkedIn) and a 1-100 character, no-control-character rule (YouTube). Reserved X routes are rejected. Labels render as React text only. Unit tests cover the rejections. |
| T-04-SC | Tampering | npm/pip/cargo installs | high | mitigate | No packages added. Any install requires the package-legitimacy gate and a blocking human checkpoint. |
</threat_model>

<verification>
- pnpm check passes.
- DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts passes.
- pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/linkedin.spec.ts passes.
</verification>

<success_criteria>
- X shows the @handle through either nav element.
- LinkedIn and YouTube try every available source.
- Unreadable names keep the fixed fallback.
</success_criteria>

<output>
Create `.planning/phases/04-youtube-x-and-linkedin/04-11d-SUMMARY.md` when done
</output>
