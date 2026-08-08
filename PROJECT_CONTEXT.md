# Round Recall — Project Context

> Single entry point for anyone (human or Claude) working on this project or
> anything derived from it: case studies, portfolio writeups, related specs,
> new features. Layer 1 is the product story. Layer 2 is the technical map,
> which points into the detailed docs rather than duplicating them.
>
> Keep this file current. When a major decision lands or the state changes,
> update it in the same session.

---

## Layer 1 — The product story

### What this is

A golf analytics app for one player on one course (Hayden Lake CC), built
entirely on recall: no GPS, no sensors, no live entry. After a round, the
player taps through every shot from memory in under 5 minutes and gets a
strokes-gained breakdown of where the round actually went.

The constraint is the moat. Playing the same holes forever means your own
history can eventually become the optimal-reference dataset for these exact
greens. That's what the name points at: **Round Recall** names the
memory-based-input moat and scales beyond one course.

Naming status: the name is **locked as Round Recall** and `roundrecall.com`
is the canonical domain (decided 2026-06-10; see `docs/POSITIONING.md` for the
positioning and name rationale). The UI and page metadata now read Round Recall
everywhere (tab title, PWA manifest name, OG/share card, welcome overlay). The
only remaining rename is the GitHub repo (`advancedclubstats/golf-tracker`) — a
pending backlog item, deferred until right before the link is actively shared.

### Who it's for

v1 is one user: Matt, a scratch golfer and the developer. No accounts, no
auth screens. The deployed app is public read-only as a portfolio piece;
writes are owner-only behind a cookie gate. Post-v1 audience: any serious
golfer who plays the same course repeatedly and wants precise retrospective
analytics.

### The core decision

Strokes Gained is the single engine. The old heuristic "Strokes Lost" /
"What to Work On" logic was deleted, not deprecated. Everything prescriptive
flows from SG, and every recommendation drills down to its own raw shots
(raw → meaning → impact), so there is no black box to reverse-engineer.

Engine hardening, in the order it shipped:

1. Swapped the PGA Tour baseline for Broadie's scratch baseline, which makes
   magnitudes meaningful and cleans the category ranking.
2. Architected a self-baseline blend seam (the `Baseline` interface) so the
   player's own history can later replace the published tables per cell.
3. Gated all prescriptions on sample size: clubs n≥15, buckets n≥10.
   Below-threshold cuts never drive a recommendation.
4. Deleted the second engine.

### The one field SG can't compute

`decision_quality` (Good/Bad, one tap, default Good) with four triggers: too
much risk, wrong club, wrong line, acted hastily. It splits losses into "fix
by thinking" vs "fix by practice," the variance-vs-error layer. Two old
manual fields were removed because SG now does their job objectively
(`situation_created`) or they were too subjective to mark (`short_sided`).
Everything else is derived: penalties off the tee, three-putts, double-chips,
bogey-from-inside-150, birdie and big-number rates.

### The key diagnostic insight

The putting "leak" was largely an approach-proximity problem wearing a
putting costume. The player putts fine; he's just far away constantly
(100 of ~169 first putts came from 10+ feet). SG attributes the stroke to
the right link in the chain, which is the whole argument for the engine.

### The killer screen

Hole-level SG attribution: per hole, expected vs actual score with a
tee / approach / short-game / putting breakdown. Shipped as "Cost by hole"
on the Holes page. No commercial app can do this, because no commercial app
has clean retrospective shot data for one player on one course.

### The first-domino read

SG grades each shot independently, but a blow-up hole is a cascade. On the
per-round recall ledger, blow-up holes now name **the one shot the round turned
on** — "The round turned on shot N — off the tee / the approach / the putt" —
and treat what follows as forced recovery. It corrects two ways SG's
shot-by-shot view misleads: it walks blame back from a forced punch-out to the
drive that created the trouble (difficulty SG can't see, e.g. a tree), and it
folds in the player's own swing rating so a bad swing with a lucky bounce isn't
forgiven. This is the `docs/POSITIONING.md` domino metaphor made literal, and a
concrete demonstration of where to trust the model vs. where to patch its blind
spots (PM judgment for the portfolio narrative). Engine in
`lib/analytics/firstDomino.ts`; surfaced via `roundRecall`.

### The recall exit beat

Logging a round carries real activation energy, but the all-time SG numbers
barely move (a cumulative-mean denominator problem, not a display one). So the
round-recall exit (`RoundRecall.tsx`) now shows at most **one** recent-form beat,
priority-selected: a broken personal-best streak outranks a recent-form move
outranks nothing. Most rounds show one calm line; some show none — that
restraint is the point (one place only, never a stack of celebrations). Both
reads are pure (D-05) and computed *as of the round being viewed*:
`lib/analytics/recentForm.ts` (per-category last-N vs prior-N SG, the fast
denominator all-time can't give) and `recordsBrokenBy` in `streaks.ts`. A
notable honesty fix: a "record" only fires on a genuine *comeback* (a prior mark
stood, broke, then got beaten), not when one long-lived streak extends its own
record — the literal "passed prior best" rule fired on 12/19 of Matt's rounds
and was wallpaper. Finishes DL-025's unshipped half; items 3–4 of the proposal
(`docs/pm-loop/recent-form-proposal.md`) stay deferred.

### Practice games (shipped)

A practice module scored against the **same scratch baseline as real rounds**,
with a personal leaderboard — your own sessions ranked, a number to beat (the
Tiger-5 honest-measurement precedent; a social/multi-player board stays an
explicit anti-goal). The core insight that keeps entry light: SG to hole-out
needs only the start state (yards + lie) plus strokes taken — not shot-by-shot —
so you tap one number per ball.

First and only game shipped (deliberately, per the Lane-3 cheap-test-first
gate): **The Zone 9** — nine wedges holed out, three each from 90 / 70 / 50 yd
off the fairway, par 3/ball (par 27). The headline is total strokes vs par (the
number to beat); total SG vs scratch sits beside it as the honest read. Earned
markers (new personal record, clean sweep) show on the leaderboard. Reached via
the bottom-bar **+** (a two-option start menu: log a round / practice game), not
its own tab.

Still on the horizon: more games (adding one is a code config object, not a DB
change), and making practice engine-*prescribed* (diagnose → practice → verify)
rather than a fixed menu. Before generalizing, confirm the loop pulls Matt — he
logs a couple of real sessions and reaches to beat his number unprompted.

### Why this project exists beyond golf

It's also a portfolio piece for Matt's PM job search. The PM judgment it
demonstrates: framing the right problem (recoverable strokes, not vanity
stats), choosing one rigorous engine and killing a working heuristic system
to get there, gating outputs on sample size instead of overclaiming, and
adding exactly one new input field where the data demanded it. When writing
about this project for an external audience, read
`~/CoWork/ABOUT ME/anti-ai-writing-style.md` first and follow it.

---

## Layer 2 — Technical map

### Stack in one line

Next.js (App Router) + TypeScript + Tailwind/shadcn, Supabase Postgres (no
RLS yet; hardcoded `user_id` UUID), Vercel, mobile-first PWA. All analytics
in TypeScript in `lib/analytics/` (no SQL views, no Supabase imports there).

### State of the project (as of 2026-06-09)

- **Engine & Display Spec v1 epic: complete.** Scratch baseline, sample-size
  gates, second engine deleted, `decision_quality` wired end to end,
  decision/execution split, ranked leak list with three-depth drilldown,
  dashboard answer-order rebuild, hole-level SG attribution.
- **Deployed** on Vercel, public read-only, owner writes via `OWNER_KEY`
  cookie. `requireOwner` enforced server-side in all mutating actions.
- **Welcome overlay** (`components/WelcomeOverlay.tsx`) frames it as a
  portfolio project and houses owner sign-in. Its credibility chip links to
  **`/thinking`** (`app/thinking/page.tsx`), a static PM-judgment page (the bet,
  the tradeoffs, what got cut) for serious evaluators; copy source of truth is
  `docs/thinking-page-draft.md`.
- Open follow-ups live in `docs/BACKLOG.md` (verify scratch long-game
  magnitudes, enable the self-baseline blend when cells fill, drop the two
  retired columns, OG/share metadata, full Round Recall rename).

### Where everything lives

| Question | File |
|---|---|
| What's the name, positioning, and pitch? | `docs/POSITIONING.md` |
| What does the app do and why? | `docs/PRD.md` |
| How is it built (stack, routes, conventions)? | `docs/SPEC.md` |
| What's the schema? | `docs/DATA_MODEL.md`, `ERD.md` |
| What's locked and must not be re-opened casually? | `DECISIONS.md` (D-01…D-10) |
| What's next / current state? | `docs/BACKLOG.md` |
| Analytics source of truth (legacy) | `docs/golf_stats.gs` |
| Design handoffs | `docs/design/` |
| Deploy steps | `docs/DEPLOY.md` |

Conflicts: `DECISIONS.md` beats `SPEC.md` where they disagree (known case:
`total_score`, see D-01). The backlog reflects reality better than either.

### Decisions most likely to bite you

- **D-01**: no `total_score` column anywhere; always derive from shots.
- **D-02 / migration 013**: enum values are enforced by Zod only, never DB
  CHECK constraints. Changing the bag or an enum is a code deploy.
- **D-05**: `lib/analytics/` takes plain typed arrays, zero Supabase
  imports, independently testable.
- **D-08**: practice *rounds* (logged in `rounds`) count in all analytics, on
  purpose. **Practice *games* are a different entity and are walled off** (see
  below) — they deliberately do NOT count in real-round analytics. Not a re-open
  of D-08.
- Sample-size gates (`lib/analytics/gates.ts`) govern prescription
  eligibility everywhere. Show the n next to every cut.

### Practice games — walled-off data path

Practice games (DL-022) must never pollute round/shot analytics. The wall:

- **Tables:** `practice_sessions` + `practice_results` only (migration
  `023_practice_games.sql`). The `shots` / `rounds` tables are never touched.
- **Reads:** `lib/db/practice.ts` is the *only* path that touches `practice_*`,
  and it never reads `shots`/`rounds`. Conversely, no real-round analytic
  (dashboard / leaks / holes / momentum / streaks / distance) reads `practice_*`
  — verify this stays true in review.
- **Games are code, not data** (mirrors D-02): the registry lives in
  `lib/practice/games.ts`; `practice_sessions.game_id` is a text key into it.
  Adding a game is a config object + deploy, no DB change.
- **Derive, don't store** (D-01): only raw per-ball `strokes` are stored. Score,
  score-to-par, SG, leaderboard rank, and the record/clean-sweep markers are all
  computed by the pure `lib/practice/scoring.ts` (D-05; tested) against the same
  `sg-baseline.ts` scratch baseline as rounds. The 90/70/50 wedge cells are
  marked VERIFY, so the leaderboard ranks by strokes; SG is shown but its
  magnitude is provisional (DL-002 posture).
- **Writes follow the sandbox model**, like rounds/shots: `createPracticeSession`
  scopes by `getDataScopeUserId` with no owner gate, so a logged-out visitor logs
  into their own isolated, ephemeral sandbox. A new sandbox is seeded with a copy
  of the owner's practice sessions too (`seed_sandbox`, migration 025), so a guest
  sees the owner's current state and can add/edit freely; it's purged after 24h
  (`purge_sandboxes`, migration 024). The owner writes real data. Each scope's
  leaderboard shows only its own sessions.

### Score-only rounds — shots-optional data path (DL-029)

Some rounds (member-guest, travel) get played without the time/memory to log
shots. A **score-only round** captures just the scorecard: per-hole scores, no
shots. It feeds **scoring** analytics (distribution, records, vs-par, birdies)
but is **invisible to strokes-gained / shot** analytics — by construction, not
by a filter:

- **Shots are optional.** A round is `rounds.entry_mode = 'full' | 'score_only'`.
  Full rounds derive score from shots (D-01, unchanged). Score-only rounds store
  per-hole scores in a new `hole_scores` table (a *scoped* D-01 exception, same
  precedent as practice games storing raw `strokes`). Migration `026`.
- **The wall is absence of data.** A score-only round writes nothing to `shots`,
  so every SG/shot analytic (which reads `shots`) simply can't see it — nothing
  to skip or filter. `lib/db/holeScores.ts` is the only reader of `hole_scores`;
  no SG/shot analytic imports it.
- **The blend seam** is one projection, `HoleScore {roundId,hole,par,strokes}`
  (`lib/analytics/core.ts`). Scoring reducers consume the *union* of shot-logged
  holes (narrowed to it) and score-only holes; the stat line stays on `complete`.
  Threaded into `computeDashboard` / `computeRoundList` / `computeBirdieBoard`
  (all pure, D-05; conceded holes dropped by `toHoleScores`).
- **Honesty:** score-only rounds carry a "Scorecard" badge in the rounds list and
  a dashboard snapshot footnote ("Scoring includes N holes from scorecards…") so a
  blank FW%/SG never reads as a real zero. Entry is a scorecard screen at
  `/scorecard/new` (FAB → "Enter a scorecard"; pars prefilled from course setup).
- **MVP shipped; fast-follow deferred:** the holes-table mixed columns, the
  score-based streaks blend, and a score-only view of the round-detail page (today
  it shows the shot ledger's "no shots yet"). See `docs/score-only-rounds-plan.md`.

### Working conventions

- Sessions without a ticket: read `docs/BACKLOG.md`, propose the top
  unblocked item, confirm before starting. Keep the backlog current.
- The original Engine & Display Spec v1 (`golf-app-spec.md`) was a chat
  artifact and is not in the repo; its content is reflected in the backlog
  epic and in this file.
