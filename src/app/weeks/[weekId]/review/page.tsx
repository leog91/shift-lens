import { getWeekData } from "@/lib/week-data";
import { notFound } from "next/navigation";
import { WeeklyReviewClient } from "@/components/WeeklyReviewClient";
import { WeekCoverage } from "@/components/WeekCoverage";
import { isLocalDataMode } from "@/lib/data-mode";
import { reviewCounts, reviewDocument, reviewEntries, reviewFilter } from "@/lib/weekly-review";
import { reviewVersion } from "@/lib/weekly-review-save";

export default async function ReviewPage({ params, searchParams }: { params: Promise<{ weekId: string }>; searchParams: Promise<{ queue?: string; row?: string }> }) {
  const { weekId } = await params;
  const week = getWeekData(weekId);
  if (week.id !== weekId) notFound();
  const { queue, row } = await searchParams;
  const entries = reviewEntries(week).map(entry => {
    const document = reviewDocument(week, entry);
    return { ...entry, document, version: reviewVersion(entry, document) };
  });
  const focused = row ? entries.find(entry => entry.row.id === row && (!queue || reviewFilter(entry) === queue)) : undefined;
  const counts = reviewCounts(week);
  const filter = queue === "actual" || queue === "planned" || queue === "questions" || queue === "other" ? queue
    : focused ? reviewFilter(focused)
      : counts.actual ? "actual" : counts.planned ? "planned" : counts.questions ? "questions" : counts.other ? "other" : "actual";
  return (
    <section className="space-y-4">
      <h1 className="text-3xl font-bold">Review queue</h1>
      <WeekCoverage week={week} />
      <WeeklyReviewClient key={`${weekId}:${filter}:${focused?.version ?? ""}`} weekId={week.id} entries={entries} filter={filter} initialEntry={focused?.version} readOnly={!isLocalDataMode()} reviewItems={week.reviewItems} />
    </section>
  );
}
