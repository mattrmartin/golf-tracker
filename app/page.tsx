import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getAllShots } from "@/lib/db/shots";
import { getAllRounds } from "@/lib/db/rounds";
import { getAllHoleScores, toHoleScores } from "@/lib/db/holeScores";
import { computeDashboard } from "@/lib/analytics/dashboard";
import { computeStreaks } from "@/lib/analytics/streaks";
import { computeBirdieBoard } from "@/lib/analytics/birdies";
import { getDashboardSG } from "@/lib/sg-server";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { BrandHeader } from "@/components/nav/PageHeader";
import { TAGLINE } from "@/lib/constants";

// Render on every request so direct DB changes (e.g. the sheet import) and
// app writes are always reflected. Single-user app — dynamic cost is negligible.
export const dynamic = "force-dynamic";

export default async function Home() {
  // Reads go through lib/db in Server Components; analytics are pure.
  const [shots, rounds, holeScoreRows] = await Promise.all([
    getAllShots(),
    getAllRounds(),
    getAllHoleScores(),
  ]);
  // Score-only holes (DL-029) feed the scoring analytics; conceded holes dropped.
  const scoreOnly = toHoleScores(holeScoreRows);
  const data = computeDashboard(shots, rounds, scoreOnly);
  const { sg, leaks, momentum, recentForm } = await getDashboardSG({ shots, rounds });
  const streaks = computeStreaks(shots, rounds);
  // Seasonal: Hayden Lake runs April→October, so a year is one season. Build an
  // "All time" board plus one per season (newest first) for the board's selector.
  const seasonYears = [...new Set(rounds.map((r) => Number(r.date.slice(0, 4))))].sort(
    (a, b) => b - a,
  );
  const birdieBoards = [
    { key: "all", label: "All time", board: computeBirdieBoard(shots, rounds, null, scoreOnly) },
    ...seasonYears.map((y) => ({
      key: String(y),
      label: String(y),
      board: computeBirdieBoard(shots, rounds, y, scoreOnly),
    })),
  ];

  // Empty state — no complete holes logged yet.
  if (data.snapshot.holesLogged === 0) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Round Recall</h1>
        <p className="text-sm text-muted-foreground">{TAGLINE}</p>
        <Link
          href="/rounds/new"
          className={cn(buttonVariants(), "mt-2 h-14 px-8 text-base font-semibold")}
        >
          New Round →
        </Link>
      </main>
    );
  }

  return (
    // Calm Brief is a single editorial column, designed mobile-first at 390px
    // (outer padding 24 / 22 / 30) — kept narrow on desktop too.
    <main className="mx-auto w-full max-w-md flex-1 px-[22px] pb-[30px] pt-6">
      <BrandHeader />
      <Dashboard
        data={data}
        sg={sg}
        leaks={leaks}
        momentum={momentum}
        recentForm={recentForm}
        streaks={streaks}
        birdieBoards={birdieBoards}
      />
    </main>
  );
}
