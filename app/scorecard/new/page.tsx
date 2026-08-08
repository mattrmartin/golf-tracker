import Link from "next/link";
import { HomeIcon } from "lucide-react";
import { getCourses, getCourseTees, getCourseHoles } from "@/lib/db/courses";
import { ScorecardEntryForm, type ScorecardCourse } from "./ScorecardEntryForm";

export const dynamic = "force-dynamic";

/**
 * Score-only round entry (DL-029): the scorecard flow for rounds played without
 * time/memory to log shots. Open to everyone (owner → real data, visitors →
 * sandbox), like New Round. Pars come from course setup so the player only taps
 * a score per hole.
 */
export default async function NewScorecardPage() {
  const courses = await getCourses();
  const options: ScorecardCourse[] = await Promise.all(
    courses.map(async (c) => {
      const [tees, holes] = await Promise.all([
        getCourseTees(c.id),
        getCourseHoles(c.id),
      ]);
      const pars: Record<number, number> = {};
      for (const h of holes) pars[h.hole_number] = h.par;
      return {
        id: c.id,
        name: c.name,
        tees: tees.map((t) => ({ id: t.id, name: t.name })),
        pars,
      };
    }),
  );

  return (
    <main className="mx-auto flex w-full max-w-lg flex-col gap-6 p-6">
      {/* Focused flow, no bottom bar — carry its own escape back to the dashboard. */}
      <Link
        href="/"
        aria-label="Home"
        className="flex size-11 items-center justify-center rounded-xl border-[1.5px] border-input bg-card text-foreground shadow-sm transition-colors hover:border-ink-300"
      >
        <HomeIcon className="size-5" />
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Enter a scorecard</h1>
        <p className="text-sm text-muted-foreground">
          For a round you didn’t log shot by shot. Scores feed your scoring stats
          and records — not strokes gained.
        </p>
      </div>
      <ScorecardEntryForm courses={options} />
    </main>
  );
}
