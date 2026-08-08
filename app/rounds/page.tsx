import { getAllShots } from "@/lib/db/shots";
import { getAllRounds } from "@/lib/db/rounds";
import { getAllHoleScores, toHoleScores } from "@/lib/db/holeScores";
import { computeRoundList } from "@/lib/analytics/rounds";
import { computeRoundBreakdowns } from "@/lib/analytics/roundCard";
import { getEnrichedShots } from "@/lib/sg-server";
import { isOwner } from "@/lib/auth/owner";
import { isSandbox } from "@/lib/auth/scope";
import { PageHeader } from "@/components/nav/PageHeader";
import { RoundsList, type RoundListRow } from "@/components/rounds/RoundsList";
import { SESSION_TYPE_LABELS } from "@/lib/constants";

export const dynamic = "force-dynamic";

export default async function RoundsPage() {
  const [rawShots, rounds, holeScoreRows, owner, sandbox] = await Promise.all([
    getAllShots(),
    getAllRounds(),
    getAllHoleScores(),
    isOwner(),
    isSandbox(),
  ]);
  // Visitors manage their own sandbox rounds (delete), same as the owner.
  const canWrite = owner || sandbox;
  // Tee-distance-filled shots so round-level SG is computable (shared seam).
  const { shots } = await getEnrichedShots({ shots: rawShots, rounds });
  const scoreOnly = toHoleScores(holeScoreRows);
  const list = computeRoundList(shots, rounds, scoreOnly);
  const breakdowns = computeRoundBreakdowns(shots);

  const subLabel = (r: (typeof list)[number]) => {
    // Score-only rounds (DL-029) have no shots — label by scored holes.
    if (r.entryMode === "score_only") {
      return `Scorecard · ${r.completeHoles} hole${r.completeHoles === 1 ? "" : "s"}`;
    }
    return `${SESSION_TYPE_LABELS[r.sessionType]}${
      r.completeHoles > 0
        ? ` · ${r.completeHoles} hole${r.completeHoles === 1 ? "" : "s"}`
        : r.shotCount > 0
          ? ` · ${r.shotCount} shot${r.shotCount === 1 ? "" : "s"} logged`
          : " · no shots yet"
    }`;
  };

  const items: RoundListRow[] = list.map((r) => ({
    id: r.id,
    date: r.date,
    subLabel: subLabel(r),
    scorecard: r.entryMode === "score_only",
    complete: r.completeHoles > 0,
    strokes: r.strokes,
    vsPar: r.vsPar,
    // Score-only rounds have no shot-level SG breakdown to expand.
    breakdown: r.entryMode === "score_only" ? null : breakdowns.get(r.id) ?? null,
  }));

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 p-4">
      <PageHeader title="Rounds" />

      {list.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          No rounds yet. Start one with “New Round”.
        </p>
      ) : (
        <RoundsList rounds={items} owner={canWrite} />
      )}
    </main>
  );
}
