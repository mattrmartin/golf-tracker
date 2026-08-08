"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { RoundInsertSchema, type RoundInsert } from "@/lib/schemas/round";
import {
  ScoreOnlyRoundInsertSchema,
  type ScoreOnlyRoundInsert,
} from "@/lib/schemas/holeScore";
import { createServerClient } from "@/lib/supabase/server";
import { getDataScopeUserId, userDataTag } from "@/lib/auth/scope";
import { getPostHogClient } from "@/lib/posthog-server";

/**
 * Create a new round. Validates input with RoundInsertSchema before touching
 * the DB. Throws on validation failure or DB error — never returns silently.
 *
 * Cache: revalidates '/' so the dashboard reflects the new round immediately.
 */
export async function createRound(data: RoundInsert): Promise<{ id: string }> {
  // Scope to the caller (owner → real data; visitor → their sandbox). No owner
  // gate: visitors create rounds in their own isolated copy.
  const userId = await getDataScopeUserId();
  // Validate first — throws ZodError if input is malformed.
  const validated = RoundInsertSchema.parse(data);

  const supabase = createServerClient();

  const { data: round, error } = await supabase
    .from("rounds")
    .insert({ ...validated, user_id: userId })
    .select("id")
    .single();

  if (error) {
    throw new Error(`Failed to create round: ${error.message}`);
  }

  revalidatePath("/");
  // Bust this scope's cached rounds/shots so the new round shows immediately.
  revalidateTag(userDataTag(userId), { expire: 0 });

  const posthog = getPostHogClient();
  if (posthog) {
    posthog.capture({
      distinctId: userId,
      event: "round_created",
      properties: {
        session_type: validated.session_type,
        has_course: validated.course_id != null,
        starting_hole: validated.starting_hole,
      },
    });
    await posthog.flush();
  }

  return { id: round.id };
}

/**
 * Create a score-only round (DL-029): a `rounds` row with
 * `entry_mode = 'score_only'` plus one `hole_scores` row per scored hole. No
 * shots are written, so the round is invisible to strokes-gained / shot
 * analytics by construction — it feeds scoring analytics only.
 *
 * Scoped to the caller like `createRound` (owner → real data; visitor → their
 * sandbox), no owner gate. Validates the payload, inserts the round, then the
 * hole rows; on a hole-insert failure the round is cleaned up so a half-written
 * scorecard can't linger. Throws on any failure — never silent.
 */
export async function createScoreOnlyRound(
  data: ScoreOnlyRoundInsert,
): Promise<{ id: string }> {
  const userId = await getDataScopeUserId();
  const validated = ScoreOnlyRoundInsertSchema.parse(data);

  const supabase = createServerClient();

  const { data: round, error: roundErr } = await supabase
    .from("rounds")
    .insert({
      user_id: userId,
      date: validated.date,
      // Written silently, like full rounds (D-13) — the column/readers need it.
      session_type: "Full18",
      entry_mode: "score_only",
      course_id: validated.course_id ?? null,
      tee_id: validated.tee_id ?? null,
    })
    .select("id")
    .single();

  if (roundErr) {
    throw new Error(`Failed to create scorecard round: ${roundErr.message}`);
  }

  const rows = validated.holes.map((h) => ({
    round_id: round.id,
    user_id: userId,
    hole: h.hole,
    par: h.par,
    strokes: h.strokes,
    conceded: h.conceded,
  }));
  const { error: holesErr } = await supabase.from("hole_scores").insert(rows);
  if (holesErr) {
    // Best-effort cleanup so a round with no scores can't linger in the list.
    await supabase.from("rounds").delete().eq("id", round.id).eq("user_id", userId);
    throw new Error(`Failed to save hole scores: ${holesErr.message}`);
  }

  revalidatePath("/");
  revalidatePath("/rounds");
  revalidateTag(userDataTag(userId), { expire: 0 });

  const posthog = getPostHogClient();
  if (posthog) {
    posthog.capture({
      distinctId: userId,
      event: "score_only_round_created",
      properties: { holes: validated.holes.length },
    });
    await posthog.flush();
  }

  return { id: round.id };
}

/**
 * Delete a round and all of its shots. Shots (migration 002) and any
 * score-only `hole_scores` (migration 026) are removed by their
 * `on delete cascade` FKs, so this is a single delete for both round kinds.
 * Throws on DB error. Cache: revalidates '/' (dashboard) and '/rounds'.
 */
export async function deleteRound(id: string): Promise<void> {
  // The user_id filter scopes the delete to the caller's own rows, so a visitor
  // can only delete their sandbox rounds (never the owner's).
  const userId = await getDataScopeUserId();
  const supabase = createServerClient();

  const { error } = await supabase
    .from("rounds")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    throw new Error(`Failed to delete round: ${error.message}`);
  }

  revalidatePath("/");
  revalidatePath("/rounds");
  // Bust this scope's cached rounds/shots so the deletion is reflected at once.
  revalidateTag(userDataTag(userId), { expire: 0 });

  const posthog = getPostHogClient();
  if (posthog) {
    posthog.capture({
      distinctId: userId,
      event: "round_deleted",
    });
    await posthog.flush();
  }
}
