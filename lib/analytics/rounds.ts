/**
 * Round list summary (P3-T3).
 *
 * Per-round rollup for the round browser. Unlike the dashboard (which only
 * counts complete holes), this lists EVERY round — including empty/partial ones
 * — so the browser can show rounds still being logged.
 *
 * Layer rules: zero Supabase imports; pure over plain arrays; reuses core.
 */

import {
  aggregateByRoundHole,
  enrichRoundHole,
  type HoleScore,
} from "@/lib/analytics/core";
import type { ShotRow } from "@/lib/schemas/shot";
import type { RoundRow } from "@/lib/schemas/round";
import type { SessionType } from "@/lib/constants";

export interface RoundListItem {
  id: string;
  date: string;
  sessionType: SessionType;
  /** How the round was entered (DL-029) — `'score_only'` rows show a badge and
   *  never have shot-derived stats. */
  entryMode: "full" | "score_only";
  /** Total shots logged on the round (any hole, complete or not). 0 for score-only. */
  shotCount: number;
  /** Number of scored holes: complete shot-logged holes, or scorecard holes. */
  completeHoles: number;
  /** Strokes summed over scored holes. */
  strokes: number;
  /** Par summed over scored holes. */
  par: number;
  /** `strokes - par` over scored holes. */
  vsPar: number;
}

/**
 * Build the round list. Output preserves the order of `rounds` (callers pass
 * them newest-first). Full rounds derive their stats from shots; score-only
 * rounds (DL-029) derive them from `scoreOnly` hole scores (already
 * conceded-filtered by the caller). Rounds with neither appear zeroed.
 */
export function computeRoundList(
  shots: readonly ShotRow[],
  rounds: readonly Pick<RoundRow, "id" | "date" | "session_type" | "entry_mode">[],
  scoreOnly: readonly HoleScore[] = [],
): RoundListItem[] {
  const shotCount = new Map<string, number>();
  for (const s of shots) {
    shotCount.set(s.round_id, (shotCount.get(s.round_id) ?? 0) + 1);
  }

  interface Agg {
    holes: number;
    strokes: number;
    par: number;
  }
  const statsByRound = new Map<string, Agg>();
  const bump = (roundId: string, strokes: number, par: number) => {
    let a = statsByRound.get(roundId);
    if (!a) {
      a = { holes: 0, strokes: 0, par: 0 };
      statsByRound.set(roundId, a);
    }
    a.holes++;
    a.strokes += strokes;
    a.par += par;
  };

  for (const e of aggregateByRoundHole(shots)
    .filter((r) => r.complete)
    .map(enrichRoundHole)) {
    bump(e.roundId, e.strokes, e.par);
  }
  for (const h of scoreOnly) bump(h.roundId, h.strokes, h.par);

  return rounds.map((r) => {
    const a = statsByRound.get(r.id);
    const strokes = a?.strokes ?? 0;
    const par = a?.par ?? 0;
    return {
      id: r.id,
      date: r.date,
      sessionType: r.session_type,
      entryMode: r.entry_mode,
      shotCount: shotCount.get(r.id) ?? 0,
      completeHoles: a?.holes ?? 0,
      strokes,
      par,
      vsPar: strokes - par,
    };
  });
}
