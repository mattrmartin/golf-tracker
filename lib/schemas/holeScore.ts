/**
 * Zod schemas for the `hole_scores` table (DL-029, score-only rounds).
 *
 * A score-only round stores one row per scored hole here instead of shots. This
 * is the single source of truth for hole-score validation — never inline it.
 *
 * HoleScoreInput       — one hole's score, as entered.
 * ScoreOnlyRoundInsert — the whole scorecard payload the entry screen submits.
 * HoleScoreRow         — a row returned from the DB.
 */

import { z } from "zod";
import { uuidString } from "@/lib/schemas/common";

// ─── One hole ─────────────────────────────────────────────────────────────────

export const HoleScoreInputSchema = z.object({
  hole: z.coerce.number().int().min(1).max(18),
  // Par 3/4/5 only — matches the shots/course_holes CHECK and the DB.
  par: z.coerce.number().int().min(3).max(5),
  // Gross strokes on the hole. Upper bound is a sanity cap, not a rule.
  strokes: z.coerce.number().int().min(1).max(20),
  // Picked up / conceded holes are stored but excluded from scoring.
  conceded: z.boolean().default(false),
});

export type HoleScoreInput = z.infer<typeof HoleScoreInputSchema>;

// ─── The scorecard payload (whole round) ──────────────────────────────────────

export const ScoreOnlyRoundInsertSchema = z.object({
  /** Round date as YYYY-MM-DD. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format"),
  /** Optional course this scorecard was played on. */
  course_id: uuidString.nullish(),
  /** Optional tee played from. */
  tee_id: uuidString.nullish(),
  /** The scored holes (1–18). Conceded holes may be included (stored, unscored). */
  holes: z.array(HoleScoreInputSchema).min(1).max(18),
});

export type ScoreOnlyRoundInsert = z.infer<typeof ScoreOnlyRoundInsertSchema>;
export type ScoreOnlyRoundInsertInput = z.input<typeof ScoreOnlyRoundInsertSchema>;

// ─── Row (returned from DB) ───────────────────────────────────────────────────

export const HoleScoreRowSchema = z.object({
  id: uuidString,
  round_id: uuidString,
  user_id: uuidString,
  hole: z.number().int(),
  par: z.number().int(),
  strokes: z.number().int(),
  conceded: z.boolean(),
  created_at: z.string(),
});

export type HoleScoreRow = z.infer<typeof HoleScoreRowSchema>;
