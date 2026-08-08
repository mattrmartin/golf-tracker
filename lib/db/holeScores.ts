/**
 * Database query functions for the `hole_scores` table (reads) — DL-029.
 *
 * This is the ONLY module that reads `hole_scores`, and it never touches
 * `shots` / `rounds`. Conversely, no strokes-gained / shot analytic imports
 * this file — that separation is the score-only wall (see the plan doc). Keep
 * both directions true in review.
 *
 * Call from Server Components and server actions only. Never from a client
 * component.
 */

import { z } from "zod";
import { unstable_cache } from "next/cache";
import { createServerClient } from "@/lib/supabase/server";
import { withRetry } from "@/lib/supabase/retry";
import { HoleScoreRowSchema, type HoleScoreRow } from "@/lib/schemas/holeScore";
import { getDataScopeUserId, userDataTag } from "@/lib/auth/scope";
import type { HoleScore } from "@/lib/analytics/core";

const HoleScoreRowsSchema = z.array(HoleScoreRowSchema);

/**
 * Every hole-score row for the caller's scope. Cached and busted under the same
 * `userDataTag` as rounds/shots (the score-only writes bust it), so a scorecard
 * shows immediately. The 60s revalidate backstops out-of-band writes.
 */
export async function getAllHoleScores(): Promise<HoleScoreRow[]> {
  const userId = await getDataScopeUserId();
  return getAllHoleScoresCached(userId);
}

function getAllHoleScoresCached(userId: string): Promise<HoleScoreRow[]> {
  return unstable_cache(
    async () => {
      const supabase = createServerClient();
      const { data, error } = await withRetry(() =>
        supabase
          .from("hole_scores")
          .select("*")
          .eq("user_id", userId)
          .order("round_id", { ascending: true })
          .order("hole", { ascending: true }),
      );
      if (error) {
        throw new Error(`Failed to fetch hole scores: ${error.message}`);
      }
      return HoleScoreRowsSchema.parse(data);
    },
    ["all-hole-scores", userId],
    { tags: [userDataTag(userId)], revalidate: 60 },
  )();
}

/**
 * Project raw rows into the scoring-only {@link HoleScore} shape the analytics
 * layer consumes, dropping conceded/picked-up holes (which never count in
 * scoring — the score-only equivalent of an incomplete full-round hole).
 */
export function toHoleScores(rows: readonly HoleScoreRow[]): HoleScore[] {
  return rows
    .filter((r) => !r.conceded)
    .map((r) => ({
      roundId: r.round_id,
      hole: r.hole,
      par: r.par,
      strokes: r.strokes,
    }));
}
