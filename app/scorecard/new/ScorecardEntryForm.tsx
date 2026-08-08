"use client";

/**
 * Score-only round entry (DL-029). One tap per hole: pars are prefilled from
 * course setup, the player nudges each score. No shots — this writes a
 * `score_only` round + `hole_scores` via `createScoreOnlyRound`, so it feeds
 * scoring analytics only and never touches strokes gained.
 */

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import posthog from "posthog-js";
import { CalendarIcon, MinusIcon, PlusIcon } from "lucide-react";
import { createScoreOnlyRound } from "@/actions/rounds";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fmtVsPar } from "@/lib/format";

export interface ScorecardCourse {
  id: string;
  name: string;
  tees: { id: string; name: string }[];
  /** hole number → par, from course setup. */
  pars: Record<number, number>;
}

interface HoleRow {
  hole: number;
  par: number;
  strokes: number;
  conceded: boolean;
}

const NO_COURSE = "none";

const FIELD =
  "flex min-h-14 w-full items-center gap-3 rounded-xl border-[1.5px] border-input bg-card px-4 text-base text-foreground shadow-sm transition-colors hover:border-ink-300";

function todayString() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Build 18 hole rows for a course, par from setup (default 4), score = par. */
function holesForCourse(course: ScorecardCourse | undefined): HoleRow[] {
  return Array.from({ length: 18 }, (_, i) => {
    const hole = i + 1;
    const par = course?.pars[hole] ?? 4;
    return { hole, par, strokes: par, conceded: false };
  });
}

export function ScorecardEntryForm({ courses }: { courses: ScorecardCourse[] }) {
  const router = useRouter();

  const [date, setDate] = useState(todayString());
  const [courseId, setCourseId] = useState<string | null>(courses[0]?.id ?? null);
  const [teeId, setTeeId] = useState<string | null>(
    courses[0]?.tees.find((t) => t.name === "Blue")?.id ?? courses[0]?.tees[0]?.id ?? null,
  );
  const selectedCourse = courses.find((c) => c.id === courseId);
  const [holes, setHoles] = useState<HoleRow[]>(() => holesForCourse(selectedCourse));
  const [submitting, setSubmitting] = useState(false);

  const tees = selectedCourse?.tees ?? [];

  function onCourseChange(v: string | null) {
    const id = v == null || v === NO_COURSE ? null : v;
    setCourseId(id);
    const course = courses.find((c) => c.id === id);
    setHoles(holesForCourse(course));
    setTeeId(course?.tees.find((t) => t.name === "Blue")?.id ?? course?.tees[0]?.id ?? null);
  }

  function bump(hole: number, delta: number) {
    setHoles((hs) =>
      hs.map((h) =>
        h.hole === hole
          ? { ...h, strokes: Math.min(20, Math.max(1, h.strokes + delta)) }
          : h,
      ),
    );
  }

  function toggleConcede(hole: number) {
    setHoles((hs) =>
      hs.map((h) => (h.hole === hole ? { ...h, conceded: !h.conceded } : h)),
    );
  }

  // Running total over scored (non-conceded) holes.
  const totals = useMemo(() => {
    const scored = holes.filter((h) => !h.conceded);
    const strokes = scored.reduce((s, h) => s + h.strokes, 0);
    const par = scored.reduce((s, h) => s + h.par, 0);
    return { strokes, par, vsPar: strokes - par, count: scored.length };
  }, [holes]);

  async function onSubmit() {
    if (totals.count === 0) {
      toast.error("Mark at least one hole as played.");
      return;
    }
    setSubmitting(true);
    try {
      await createScoreOnlyRound({
        date,
        course_id: courseId,
        tee_id: teeId,
        holes: holes.map((h) => ({
          hole: h.hole,
          par: h.par,
          strokes: h.strokes,
          conceded: h.conceded,
        })),
      });
      posthog.capture("score_only_round_started", { holes: totals.count });
      // Land on the rounds list (the round-detail ledger is shot-oriented and
      // would read "no shots yet" for a scorecard — a fast-follow surface).
      router.push("/rounds");
    } catch (err) {
      posthog.captureException(err);
      toast.error(err instanceof Error ? err.message : "Failed to save scorecard.");
      setSubmitting(false);
    }
  }

  const teeItems: Record<string, string> = {
    ...Object.fromEntries(tees.map((t) => [t.id, t.name])),
    [NO_COURSE]: "No tee",
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Date */}
      <div className="flex flex-col gap-2">
        <Label htmlFor="date">Date</Label>
        <div
          className={cn(
            FIELD,
            "focus-within:border-ring focus-within:ring-4 focus-within:ring-ring/15",
          )}
        >
          <CalendarIcon className="size-5 shrink-0 text-muted-foreground" />
          <input
            id="date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none"
          />
        </div>
      </div>

      {/* Course */}
      {courses.length > 0 && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="course_id">Course</Label>
          <Select
            items={{
              ...Object.fromEntries(courses.map((c) => [c.id, c.name])),
              [NO_COURSE]: "No course",
            }}
            value={courseId ?? NO_COURSE}
            onValueChange={onCourseChange}
          >
            <SelectTrigger id="course_id" className={cn(FIELD, "justify-between")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false} className="p-1">
              {courses.map((c) => (
                <SelectItem key={c.id} value={c.id} className="py-2.5 pl-3 text-base">
                  {c.name}
                </SelectItem>
              ))}
              <SelectItem value={NO_COURSE} className="py-2.5 pl-3 text-base">
                No course
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Tee */}
      {tees.length > 0 && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="tee_id">Tee</Label>
          <Select
            items={teeItems}
            value={teeId ?? NO_COURSE}
            onValueChange={(v) => setTeeId(v === NO_COURSE ? null : v)}
          >
            <SelectTrigger id="tee_id" className={cn(FIELD, "justify-between")}>
              <SelectValue placeholder="Select a tee" />
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false} className="p-1">
              {tees.map((t) => (
                <SelectItem key={t.id} value={t.id} className="py-2.5 pl-3 text-base">
                  {t.name}
                </SelectItem>
              ))}
              <SelectItem value={NO_COURSE} className="py-2.5 pl-3 text-base">
                No tee
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Hole grid */}
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <Label>Scores</Label>
          <span className="text-xs text-muted-foreground">
            Tap − / + · tap a hole # to skip a pickup
          </span>
        </div>
        <ul className="overflow-hidden rounded-xl border-[1.5px] border-input bg-card">
          {holes.map((h, i) => {
            const diff = h.strokes - h.par;
            return (
              <li
                key={h.hole}
                className={cn(
                  "flex items-center gap-3 px-3 py-2",
                  i > 0 && "border-t border-border",
                  h.conceded && "opacity-45",
                )}
              >
                <button
                  type="button"
                  onClick={() => toggleConcede(h.hole)}
                  aria-pressed={h.conceded}
                  aria-label={`Hole ${h.hole} ${h.conceded ? "picked up" : "played"}`}
                  className="flex w-14 shrink-0 flex-col items-start"
                >
                  <span className="font-mono text-sm font-semibold tabular-nums">
                    {h.hole}
                    {h.conceded && <span className="ml-1 text-[10px] font-normal">skip</span>}
                  </span>
                  <span className="text-[11px] text-muted-foreground">Par {h.par}</span>
                </button>

                <div className="flex flex-1 items-center justify-end gap-3">
                  {!h.conceded && (
                    <span
                      className={cn(
                        "w-8 text-right font-mono text-xs tabular-nums",
                        diff < 0 ? "text-primary" : diff > 0 ? "text-muted-foreground" : "text-ink-300",
                      )}
                    >
                      {diff === 0 ? "E" : fmtVsPar(diff)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => bump(h.hole, -1)}
                    disabled={h.conceded}
                    aria-label={`Hole ${h.hole} minus one`}
                    className="flex size-9 items-center justify-center rounded-lg border-[1.5px] border-input text-foreground transition-colors hover:border-ink-300 active:scale-95 disabled:opacity-40"
                  >
                    <MinusIcon className="size-4" />
                  </button>
                  <span className="w-6 text-center font-mono text-lg font-semibold tabular-nums">
                    {h.conceded ? "—" : h.strokes}
                  </span>
                  <button
                    type="button"
                    onClick={() => bump(h.hole, 1)}
                    disabled={h.conceded}
                    aria-label={`Hole ${h.hole} plus one`}
                    className="flex size-9 items-center justify-center rounded-lg border-[1.5px] border-input text-foreground transition-colors hover:border-ink-300 active:scale-95 disabled:opacity-40"
                  >
                    <PlusIcon className="size-4" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Running total + submit */}
      <div className="flex items-center justify-between rounded-xl bg-muted px-4 py-3">
        <span className="text-sm text-muted-foreground">
          {totals.count} hole{totals.count === 1 ? "" : "s"}
        </span>
        <span className="font-mono text-base font-semibold tabular-nums">
          {totals.strokes}{" "}
          <span className="text-muted-foreground">({fmtVsPar(totals.vsPar)})</span>
        </span>
      </div>

      <Button
        type="button"
        onClick={onSubmit}
        disabled={submitting}
        className="mt-1 h-14 text-base font-semibold"
      >
        {submitting ? "Saving…" : "Save scorecard →"}
      </Button>
    </div>
  );
}
