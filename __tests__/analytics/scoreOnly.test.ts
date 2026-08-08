import { describe, it, expect } from "vitest";
import { computeDashboard } from "@/lib/analytics/dashboard";
import { computeRoundList } from "@/lib/analytics/rounds";
import { computeBirdieBoard } from "@/lib/analytics/birdies";
import type { HoleScore } from "@/lib/analytics/core";
import type { ShotRow } from "@/lib/schemas/shot";

/**
 * Score-only rounds (DL-029): scorecard holes feed SCORING analytics but are
 * invisible to shot/SG stats by construction (they never enter `shots`). These
 * tests pin both halves: they reach scoring, and they never touch the stat line.
 */

let seq = 0;
function shot(p: Partial<ShotRow>): ShotRow {
  return {
    id: `00000000-0000-0000-0000-${String(seq++).padStart(12, "0")}`,
    user_id: "1b3a0171-726e-4c64-a8e0-f97a717f2851",
    round_id: "r1",
    hole: 1,
    par: 4,
    shot_no: 1,
    club: "D",
    yardage: null,
    distance_unit: null,
    start_lie: null,
    start_lie_manual: false,
    obstruction: "Clear",
    decision_quality: "Good",
    execution: 3,
    result: null,
    miss_direction: null,
    shot_shape: null,
    shot_contact: null,
    shot_start: null,
    target_offset: null,
    putt_side: null,
    putt_length: null,
    penalty: 0,
    notes: null,
    created_at: "2026-01-01T00:00:00Z",
    ...p,
  };
}

/** One full shot-logged par-4 hole scored `strokes` (FW → GIR → putts → Make). */
function fullHole(round: string, h: number, strokes: number): ShotRow[] {
  const out: ShotRow[] = [
    shot({ round_id: round, hole: h, par: 4, shot_no: 1, club: "D", result: "Fairway", start_lie: "Tee" }),
    shot({ round_id: round, hole: h, par: 4, shot_no: 2, club: "8i", result: "Green", start_lie: "Fairway", yardage: 150 }),
  ];
  for (let n = 3; n <= strokes; n++) {
    out.push(
      shot({
        round_id: round,
        hole: h,
        par: 4,
        shot_no: n,
        club: "Putter",
        start_lie: "Green",
        result: n === strokes ? "Make" : null,
        yardage: 2,
      }),
    );
  }
  return out;
}

// One full round: two par-4s, scores 4 and 4 (even par, 8 strokes / par 8).
const fullShots = [...fullHole("r1", 1, 4), ...fullHole("r1", 2, 4)];

const roundsMeta = [
  { id: "r1", date: "2026-05-01", session_type: "Full18" as const, entry_mode: "full" as const },
  { id: "r2", date: "2026-05-08", session_type: "Full18" as const, entry_mode: "score_only" as const },
];
const dashRounds = roundsMeta.map((r) => ({ id: r.id, date: r.date }));

// Score-only round r2: a birdie (par4 → 3), a par (par4 → 4), a double (par3 → 5).
const scoreOnly: HoleScore[] = [
  { roundId: "r2", hole: 1, par: 4, strokes: 3 },
  { roundId: "r2", hole: 2, par: 4, strokes: 4 },
  { roundId: "r2", hole: 3, par: 3, strokes: 5 },
];

describe("computeDashboard — score-only blend", () => {
  it("no score-only holes → identical to the two-arg call, scoreOnlyHoles 0", () => {
    const a = computeDashboard(fullShots, dashRounds);
    const b = computeDashboard(fullShots, dashRounds, []);
    expect(b).toEqual(a);
    expect(a.snapshot.scoreOnlyHoles).toBe(0);
    expect(a.snapshot.holesLogged).toBe(2); // two shot-logged holes
  });

  it("score-only holes reach scoring: counts, totals, records", () => {
    const base = computeDashboard(fullShots, dashRounds);
    const blended = computeDashboard(fullShots, dashRounds, scoreOnly);

    // Holes: 2 shot-logged + 3 scorecard = 5; three of them are scorecard.
    expect(blended.snapshot.holesLogged).toBe(5);
    expect(blended.snapshot.scoreOnlyHoles).toBe(3);
    expect(blended.snapshot.roundsLogged).toBe(2);

    // vs par: full round even (0) + score-only (-1 +0 +2 = +1) → +1 total.
    expect(blended.snapshot.totalVsPar).toBe(base.snapshot.totalVsPar + 1);

    // The scorecard birdie shows up in scoring shape + records.
    expect(blended.records.birdies).toBe(base.records.birdies + 1);
    expect(blended.scoringShape.holes).toBe(5);
    const birdieBand = blended.scoringShape.bands.find((b) => b.key === "birdie")!;
    expect(birdieBand.count).toBe(1);
    const doubleBand = blended.scoringShape.bands.find((b) => b.key === "double")!;
    expect(doubleBand.count).toBe(1);
  });

  it("the stat line stays on shot-logged holes only (the wall)", () => {
    const base = computeDashboard(fullShots, dashRounds);
    const blended = computeDashboard(fullShots, dashRounds, scoreOnly);
    expect(blended.statLine).toEqual(base.statLine);
  });

  it("a pure-scorecard history still renders, with an empty stat line", () => {
    const d = computeDashboard([], dashRounds, scoreOnly);
    expect(d.snapshot.holesLogged).toBe(3);
    expect(d.snapshot.scoreOnlyHoles).toBe(3);
    expect(d.statLine).toEqual({
      fwPct: null,
      girPct: 0,
      scramblePct: null,
      avgPutts: 0,
      threePuttPct: 0,
    });
    expect(d.records.birdies).toBe(1);
  });
});

describe("computeRoundList — score-only rows", () => {
  it("lists a score-only round with derived strokes/vsPar and no shots", () => {
    const list = computeRoundList(fullShots, roundsMeta, scoreOnly);
    const r2 = list.find((r) => r.id === "r2")!;
    expect(r2.entryMode).toBe("score_only");
    expect(r2.shotCount).toBe(0);
    expect(r2.completeHoles).toBe(3);
    expect(r2.strokes).toBe(12); // 3 + 4 + 5
    expect(r2.par).toBe(11); // 4 + 4 + 3
    expect(r2.vsPar).toBe(1);

    // The full round is unaffected.
    const r1 = list.find((r) => r.id === "r1")!;
    expect(r1.entryMode).toBe("full");
    expect(r1.completeHoles).toBe(2);
  });
});

describe("computeBirdieBoard — score-only holes count", () => {
  it("a scorecard birdie lands on the board for its season", () => {
    const board = computeBirdieBoard(fullShots, dashRounds, 2026, scoreOnly);
    const h1 = board.holes.find((h) => h.hole === 1)!;
    // Hole 1 played twice (full par + scorecard birdie); one birdie.
    expect(h1.played).toBe(2);
    expect(h1.birdies).toBe(1);
    expect(h1.birdied).toBe(true);
  });
});
