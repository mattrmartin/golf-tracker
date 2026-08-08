/**
 * Dashboard analytics.
 *
 * Returns structured data; the UI formats labels. Pure over plain arrays, zero
 * Supabase imports, reuses core primitives.
 *
 * Signature note: unlike the other analytics functions, this also takes round
 * metadata (`id` + `date`) — in our schema the round date lives on `rounds`, so
 * it's joined in here for recent-rounds ordering.
 *
 * ── Spec 2D (the second engine is deleted) ───────────────────────────────────
 * The heuristic "Strokes Lost" attribution (over → puttsLost → tee vs approach)
 * and the green%/make%/quality "What to Work On" are GONE. Everything
 * prescriptive now flows from Strokes Gained (`lib/analytics/sg.ts`) so no tab
 * contradicts another. What remains here is descriptive only: snapshot, the
 * classic stat line, recent rounds, and course records (best hole/round are
 * celebratory records, not prescriptions).
 *
 * Locked rules honored:
 *   - D-07: "Best Hole" is the lowest CUMULATIVE (strokes - par), not a single
 *     best score.
 *   - D-08: practice rounds are not filtered out (caller passes all rounds).
 */

import {
  aggregateByRoundHole,
  enrichRoundHole,
  r2,
  type HoleScore,
} from "@/lib/analytics/core";
import type { ShotRow } from "@/lib/schemas/shot";
import type { RoundRow } from "@/lib/schemas/round";

// ─── Output shapes ────────────────────────────────────────────────────────────

export interface DashboardSnapshot {
  roundsLogged: number;
  /** All scored holes (shot-logged + scorecard-only) — the scoring denominator. */
  holesLogged: number;
  /** Of `holesLogged`, how many came from scorecard-only rounds (no shot detail).
   *  Drives the honesty footnote; 0 when everything is shot-logged. */
  scoreOnlyHoles: number;
  totalVsPar: number;
  avgVsParPerRound: number;
  avgVsParPerHole: number;
}

export interface DashboardStatLine {
  fwPct: number | null;
  girPct: number;
  scramblePct: number | null;
  avgPutts: number;
  threePuttPct: number;
}

/** One band of the hole-outcome distribution, with its scratch target rate. */
export interface ScoringBand {
  key: "eagle" | "birdie" | "par" | "bogey" | "double";
  label: string;
  count: number;
  rate: number;
  /** Scratch target rate (fraction), or null. Approximate — VERIFY. */
  target: number | null;
}

/**
 * Scoring shape (spec Part 3, DECADE steal): the distribution of hole outcomes,
 * not just average vs par. The tails drive the handicap, so they get shown.
 * `net` = birdie − double+ rate, the headline "are you making more than you give
 * back" number. Scratch targets are approximate scratch-golfer outcome rates.
 */
export interface ScoringShape {
  holes: number;
  bands: ScoringBand[];
  birdieRate: number;
  doublePlusRate: number;
  net: number;
}

export interface HolePain {
  hole: number;
  par: number;
  vsPar: number;
  rounds: number;
}

export interface RecentRound {
  date: string | null;
  roundId: string;
  holes: number;
  strokes: number;
  par: number;
  vsPar: number;
}

export interface RoundRecord {
  roundId: string;
  holes: number;
  strokes: number;
  vsPar: number;
}

export interface DashboardRecords {
  bestRound: RoundRecord | null;
  worstRound: RoundRecord | null;
  bestHole: HolePain | null;
  worstHole: HolePain | null;
  birdies: number;
  eagles: number;
}

export interface DashboardData {
  snapshot: DashboardSnapshot;
  statLine: DashboardStatLine;
  scoringShape: ScoringShape;
  recentRounds: RecentRound[];
  records: DashboardRecords;
}

/** Scratch-golfer hole-outcome target rates (approximate; sum ≈ 1). VERIFY. */
const SCORING_TARGETS: Record<ScoringBand["key"], number> = {
  eagle: 0.01,
  birdie: 0.13,
  par: 0.58,
  bogey: 0.24,
  double: 0.04,
};

/** Build the scoring-shape distribution over complete holes. */
function computeScoringShape(
  holes: readonly { strokes: number; par: number }[],
): ScoringShape {
  const n = holes.length;
  const c = { eagle: 0, birdie: 0, par: 0, bogey: 0, double: 0 };
  for (const h of holes) {
    const d = h.strokes - h.par;
    if (d <= -2) c.eagle++;
    else if (d === -1) c.birdie++;
    else if (d === 0) c.par++;
    else if (d === 1) c.bogey++;
    else c.double++;
  }
  const bands: ScoringBand[] = [
    { key: "eagle", label: "Eagle+", count: c.eagle, rate: n ? c.eagle / n : 0, target: SCORING_TARGETS.eagle },
    { key: "birdie", label: "Birdie", count: c.birdie, rate: n ? c.birdie / n : 0, target: SCORING_TARGETS.birdie },
    { key: "par", label: "Par", count: c.par, rate: n ? c.par / n : 0, target: SCORING_TARGETS.par },
    { key: "bogey", label: "Bogey", count: c.bogey, rate: n ? c.bogey / n : 0, target: SCORING_TARGETS.bogey },
    { key: "double", label: "Double+", count: c.double, rate: n ? c.double / n : 0, target: SCORING_TARGETS.double },
  ];
  const birdieRate = n ? (c.eagle + c.birdie) / n : 0;
  const doublePlusRate = n ? c.double / n : 0;
  return { holes: n, bands, birdieRate, doublePlusRate, net: birdieRate - doublePlusRate };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Parse a round date to a sortable epoch; missing/invalid → 0 (sorts last). */
function dateKey(d: string | null): number {
  if (!d) return 0;
  const t = new Date(d).getTime();
  return Number.isFinite(t) ? t : 0;
}

function emptyDashboard(): DashboardData {
  return {
    snapshot: {
      roundsLogged: 0,
      holesLogged: 0,
      scoreOnlyHoles: 0,
      totalVsPar: 0,
      avgVsParPerRound: 0,
      avgVsParPerHole: 0,
    },
    statLine: {
      fwPct: null,
      girPct: 0,
      scramblePct: null,
      avgPutts: 0,
      threePuttPct: 0,
    },
    scoringShape: computeScoringShape([]),
    recentRounds: [],
    records: {
      bestRound: null,
      worstRound: null,
      bestHole: null,
      worstHole: null,
      birdies: 0,
      eagles: 0,
    },
  };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export function computeDashboard(
  shots: readonly ShotRow[],
  rounds: readonly Pick<RoundRow, "id" | "date">[],
  scoreOnly: readonly HoleScore[] = [],
): DashboardData {
  const dateOf = new Map<string, string>();
  for (const r of rounds) dateOf.set(r.id, r.date);

  // Shot-logged complete holes carry the full per-hole detail (SG + stat line).
  const complete = aggregateByRoundHole(shots)
    .filter((r) => r.complete)
    .map(enrichRoundHole);

  // The SCORING picture is the union of shot-logged holes (narrowed to a score
  // projection) and scorecard-only holes (DL-029). Every scoring reducer below
  // reads `scoreHoles`; the stat line (FW/GIR/putts) stays on `complete` — the
  // score-only wall. `scoreOnly` is already conceded-filtered by the caller.
  const scoreHoles: HoleScore[] = [
    ...complete.map((e) => ({
      roundId: e.roundId,
      hole: e.hole,
      par: e.par,
      strokes: e.strokes,
    })),
    ...scoreOnly,
  ];

  if (scoreHoles.length === 0) return emptyDashboard();

  // ── Aggregate by round ──
  interface RoundAgg {
    roundId: string;
    date: string | null;
    holes: number;
    strokes: number;
    par: number;
    vsPar: number;
  }
  const byRoundMap = new Map<string, RoundAgg>();
  for (const e of scoreHoles) {
    let ra = byRoundMap.get(e.roundId);
    if (!ra) {
      ra = {
        roundId: e.roundId,
        date: dateOf.get(e.roundId) ?? null,
        holes: 0,
        strokes: 0,
        par: 0,
        vsPar: 0,
      };
      byRoundMap.set(e.roundId, ra);
    }
    ra.holes++;
    ra.strokes += e.strokes;
    ra.par += e.par;
  }
  const byRound = Array.from(byRoundMap.values());
  for (const ra of byRound) ra.vsPar = ra.strokes - ra.par;
  byRound.sort((a, b) => dateKey(b.date) - dateKey(a.date)); // newest first

  // ── Snapshot (scoring — union) ──
  const totalStrokes = scoreHoles.reduce((s, r) => s + r.strokes, 0);
  const totalPar = scoreHoles.reduce((s, r) => s + r.par, 0);
  const totalVsPar = totalStrokes - totalPar;

  // ── Stat line (shot-logged holes only — the score-only wall) ──
  // Built solely from `complete`; a pure-scorecard history leaves it empty
  // rather than dividing by zero.
  const statLine: DashboardStatLine =
    complete.length > 0
      ? (() => {
          const par45 = complete.filter((r) => r.par >= 4);
          const girMissed = complete.filter((r) => !r.gir);
          const totalPutts = complete.reduce((s, r) => s + r.putts, 0);
          return {
            fwPct:
              par45.length > 0
                ? par45.filter((r) => r.teeResult === "Fairway").length /
                  par45.length
                : null,
            girPct: complete.filter((r) => r.gir).length / complete.length,
            scramblePct:
              girMissed.length > 0
                ? girMissed.filter((r) => r.strokes <= r.par).length /
                  girMissed.length
                : null,
            avgPutts: r2(totalPutts / complete.length),
            threePuttPct:
              complete.filter((r) => r.putts >= 3).length / complete.length,
          };
        })()
      : { fwPct: null, girPct: 0, scramblePct: null, avgPutts: 0, threePuttPct: 0 };

  // ── Best hole (lowest cumulative vs par; D-07) — a record, not a prescription ──
  interface HoleAgg {
    hole: number;
    par: number;
    strokes: number;
    parTotal: number;
    n: number;
  }
  const byHoleMap = new Map<number, HoleAgg>();
  for (const e of scoreHoles) {
    let h = byHoleMap.get(e.hole);
    if (!h) {
      h = { hole: e.hole, par: e.par, strokes: 0, parTotal: 0, n: 0 };
      byHoleMap.set(e.hole, h);
    }
    h.strokes += e.strokes;
    h.parTotal += e.par;
    h.n++;
  }
  const holesArr: HolePain[] = Array.from(byHoleMap.values()).map((h) => ({
    hole: h.hole,
    par: h.par,
    vsPar: h.strokes - h.parTotal,
    rounds: h.n,
  }));
  const bestHole =
    holesArr.length > 0
      ? holesArr.reduce((b, h) => (h.vsPar < b.vsPar ? h : b))
      : null;
  // Worst hole = the inverse of D-07: highest CUMULATIVE (strokes - par).
  const worstHole =
    holesArr.length > 0
      ? holesArr.reduce((w, h) => (h.vsPar > w.vsPar ? h : w))
      : null;

  // ── Records ──
  const bestRoundAgg =
    byRound.length > 0
      ? byRound.reduce((b, r) => (r.vsPar < b.vsPar ? r : b))
      : null;
  const worstRoundAgg =
    byRound.length > 0
      ? byRound.reduce((w, r) => (r.vsPar > w.vsPar ? r : w))
      : null;
  const birdies = scoreHoles.filter((r) => r.strokes === r.par - 1).length;
  const eagles = scoreHoles.filter((r) => r.strokes <= r.par - 2).length;

  const toRecord = (r: RoundAgg | null): RoundRecord | null =>
    r ? { roundId: r.roundId, holes: r.holes, strokes: r.strokes, vsPar: r.vsPar } : null;

  return {
    snapshot: {
      roundsLogged: byRound.length,
      holesLogged: scoreHoles.length,
      scoreOnlyHoles: scoreOnly.length,
      totalVsPar,
      avgVsParPerRound: r2(totalVsPar / byRound.length),
      avgVsParPerHole: r2(totalVsPar / scoreHoles.length),
    },
    statLine,
    scoringShape: computeScoringShape(scoreHoles),
    recentRounds: byRound.slice(0, 5).map((r) => ({
      date: r.date,
      roundId: r.roundId,
      holes: r.holes,
      strokes: r.strokes,
      par: r.par,
      vsPar: r.vsPar,
    })),
    records: {
      bestRound: toRecord(bestRoundAgg),
      worstRound: toRecord(worstRoundAgg),
      bestHole,
      worstHole,
      birdies,
      eagles,
    },
  };
}
