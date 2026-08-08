# Score-only rounds (scorecard entry) — plan (DL-029)

> Blend scorecard-only rounds into the app: they feed **scoring** analytics but
> are **invisible to strokes-gained / shot** analytics. Written so a cold session
> can act on it. Status: **MVP shipped 2026-08-08** (migration 026, entry screen,
> dashboard/rounds-list/birdie-board blend). Fast-follow tail still open — see the
> "Recommended cut" and DL-029 in `docs/BACKLOG.md`.

## The problem

Rounds get played (member-guest, travel) where there's no time to log shots and
no memory left to reconstruct them after. What survives is the **scorecard** —
per-hole score, nothing more. Today that round has no home: the whole model
derives score *from* shots (D-01: `strokes = max(shot_no) + Σpenalties`; a hole
only "counts" when its last shot = `Make`). A scorecard round has zero shots, so
it's invisible everywhere.

Goal: get those rounds in for **scoring** value (distribution, vs par, records,
birdies) **without** polluting Strokes Gained or any shot-derived stat
(FW/GIR/putts/clubs/shape/distance/leaks/decision-execution/first-domino).

## The core insight (why this is clean, not a hack)

There are two stat families, and they read different inputs:

| Family | Needs | Examples |
|---|---|---|
| **Scoring** | hole, par, strokes | distribution, vs par, records, birdies, some streaks |
| **Shot / SG** | lie, distance, club per shot | SG, FW%, GIR, putts, clubs, shape, distance, leaks |

Today scoring is *squeezed out of* shot data. The change: give scoring a **second
source** — the scorecard — so **shots become optional**. A round is either:

- **full** — shots → everything (SG + scoring), exactly as today, or
- **score_only** — per-hole scores → scoring only.

**SG stays clean by construction, not by a filter.** Every shot/SG analytic reads
the `shots` table. A score-only round writes **nothing** to `shots`. So SG doesn't
skip or ignore those rounds — there is literally nothing there to see. The wall is
enforced by *absence of data*, which can't be forgotten in review (contrast: the
practice-games wall, which is enforced by discipline).

## The seam

Every scoring stat funnels through one expression:

```ts
aggregateByRoundHole(shots).filter(r => r.complete).map(enrichRoundHole)
// → EnrichedRoundHole[]  (roundId, hole, par, strokes, gir, putts, teeResult, exec…)
```

Scoring reducers touch only `{roundId, hole, par, strokes}` off that. Shot reducers
touch `{gir, putts, teeResult, exec}`. **That field split is the entire design.**

Introduce one projection both sources produce:

```ts
type HoleScore = { roundId: string; hole: number; par: number; strokes: number };
```

- **full** rounds → `enrichRoundHole` picked down to those four fields.
- **score_only** rounds → straight from the new `hole_scores` table.

Scoring reducers consume the **union**. Shot reducers keep consuming
`enrichRoundHole` and see zero score-only rounds automatically (no shots exist).

## Schema (one migration)

- `rounds.entry_mode text not null default 'full'` — `'full' | 'score_only'`.
  Enforced by Zod only (D-02), no DB CHECK. Orthogonal to `session_type` — a
  scorecard round is still `18 Holes`; do **not** overload session_type.
- New table `hole_scores`:
  ```
  id, round_id (fk rounds), hole int, par int, strokes int,
  conceded bool default false, user_id, created_at
  unique (round_id, hole)
  ```
  This is the **scoped D-01 exception** — no shots exist to derive from, so the
  score is stored, exactly like practice games store raw `strokes`.
- Scope/sandbox: same model as rounds/shots. `hole_scores` rows scoped by
  `user_id`; deleting a round cascades its `hole_scores`. Add to the sandbox
  `seed_sandbox` copy set and the `purge_sandboxes` cleanup so guests behave like
  they do for rounds/shots.

## Data path (mirror the practice-wall discipline)

- `lib/db/holeScores.ts` — the **only** reader/writer of `hole_scores`. Never
  touches `shots`. Cache like `getAllRounds` (scope-keyed `unstable_cache`,
  `userDataTag`, 60s backstop); bust on score-only round create/delete.
- No existing shot/SG analytic imports it. Verify in review.

## Analytics changes (by surface)

Clean split — most surfaces need **zero** change.

| Surface | Blend? | Work |
|---|---|---|
| Dashboard: scoringShape, records (best/worst round + hole, birdies, eagles), snapshot vs-par, recent rounds | ✅ include | build a `scoreHoles` union in `computeDashboard`; repoint the scoring reducers at it. `statLine` (FW/GIR/putt/scramble) **stays on `complete`** |
| Rounds list (`computeRoundList`) | ✅ include | score-only path: `shotCount = 0`, `completeHoles`/`strokes`/`par` from `hole_scores`; carry `entryMode` for the badge |
| Birdie board (`computeBirdieBoard`) | ✅ include | feed the union of scores |
| Holes table (`computeHoleSummary` / `holeAttribution`) | ⚠️ mixed | score columns (avg score, vs par, cumulative, Bird%) blend; shot columns (FW/GIR/putts/3-putt/quality) + the SG breakdown show `—` for score-only rounds. Needs a per-cell "not available" marker |
| Streaks (`computeStreaks`) | ⚠️ mixed | score-based metrics (double-free holes, bogey-free par 5s) count score-only holes in the chronology; shot-based (3-putt-free, up-&-down, bogey-free approach ≤150y) skip them (invisible — a score-only round does **not** reset a shot-based streak) |
| SG, clubs, shape, distance, leaks, decision/exec, first-domino, momentum, recentForm, roundRecall | ❌ exclude | **no change** — nothing reads score-only holes |

### `computeDashboard` shape of the change

```ts
const complete = aggregateByRoundHole(shots).filter(r=>r.complete).map(enrichRoundHole);
const scoreHoles: HoleScore[] = [
  ...complete.map(({roundId,hole,par,strokes}) => ({roundId,hole,par,strokes})),
  ...scoreOnlyHoles,               // new second arg, from hole_scores
];
// scoringShape / records / best-worst hole / snapshot vsPar / recentRounds → scoreHoles
// statLine (fw/gir/putts/scramble) → complete   (UNCHANGED)
```

`computeDashboard` gains a second argument (`scoreOnlyHoles: HoleScore[]`, default
`[]`). Same pattern for `computeRoundList`, `computeBirdieBoard`, `computeStreaks`.
All stay pure (D-05); the server layer joins `hole_scores` before calling.

## Honesty / labeling (non-negotiable when blending)

A blank shot-stat must never read as a real zero.

- **Rounds list**: a "scorecard" badge on score-only rows.
- **Holes table**: em-dash + tooltip in FW/GIR/putts/SG cells for score-only
  contribution (the row is an aggregate, so the marker is "N of M plays are
  scorecard-only").
- **Snapshot**: split the "holes logged" figure into **shot-logged** (the SG
  coverage denominator) vs **scored** (the scoring denominator). Otherwise
  coverage looks padded. Small copy/format change on the dashboard snapshot.
- **Dashboard footnote** where scoring blends, one line: "includes N scorecard-only
  rounds (no shot detail)."

## Entry UX (the real net-new build)

A **score-only entry screen**, separate from the shot wizard:

- Reached from the bottom-bar **+** menu — add a third option alongside
  "Log a round" / "Practice game": **"Enter a scorecard."**
- Flow: pick **date**, **course/tee** (pars come from existing course setup), then
  **tap 18 scores** (one number per hole; par prefilled, `conceded` toggle per
  hole for picked-up holes). Live running total vs par.
- Owner-gated write (`requireOwner`), same as rounds. A logged-out visitor writes
  into their sandbox scope (consistent with rounds/practice).
- `createScoreOnlyRound` action: inserts a `rounds` row (`entry_mode='score_only'`)
  + N `hole_scores` rows in one logical write; busts the scope cache.

## Recommended build order (MVP first)

**MVP** (low blast radius, captures the value):
1. Migration (`entry_mode` + `hole_scores` + sandbox seed/purge).
2. `lib/db/holeScores.ts` + the `createScoreOnlyRound` / `deleteRound` cascade.
3. `HoleScore` type + thread `scoreOnlyHoles` into `computeDashboard`,
   `computeRoundList`, `computeBirdieBoard` (+ unit tests: union math, statLine
   still excludes, empty-arg parity with today).
4. Score-only entry screen + FAB third option.
5. Labeling: rounds-list badge, snapshot shot-logged vs scored split, dashboard
   footnote.

**Fast-follow** (the fiddly mixed tail — ~20% value, ~2× the analytics fuss):
6. Holes table mixed columns (score blend + shot-column em-dash marker).
7. Streaks partial blend (score-based metrics include, shot-based skip).

## Constraints / acceptance

- D-05: all analytic changes stay pure, zero Supabase imports, unit-tested. New
  tests: union produces same output as today when `scoreOnlyHoles = []`
  (regression guard), score-only holes reach scoring reducers, and **never** reach
  `statLine`/SG.
- D-01 exception is **scoped** to `hole_scores` only and documented as such
  (mirrors practice games); real rounds still derive from shots.
- Data wall: grep-verify no shot/SG analytic imports `holeScores.ts`.
- Every blended surface carries a label so a missing shot stat can't read as a
  real value.
- build / lint / type-check / tests green; live-verify the entry flow end-to-end
  and the dashboard blend; update `PROJECT_CONTEXT.md` (Layer 2: score-only as a
  second data class + the shots-optional model) and `docs/DATA_MODEL.md`.

## Open questions for build time

- **Do score-only rounds count toward SG-coverage denominators** anywhere beyond
  the snapshot? Audit before shipping (should be no — they have no shots).
- **Handicap/scoring records blending**: intended yes (that's the point of blend),
  but confirm best/worst-round records reading a 9-hole scorecard vs an 18-hole
  round compares fairly — records are by `vsPar`, so a partial scorecard could
  distort. Consider gating records to full-18 score-only rounds, or comparing
  per-hole.
