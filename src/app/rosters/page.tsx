import { getAllWeekData } from "@/lib/week-data";
import { isLocalDataMode } from "@/lib/data-mode";
import { getRosterBatch } from "@/lib/roster-batch";
import { RosterBatchClient } from "@/components/RosterBatchClient";

export const dynamic = "force-dynamic";

export default function RostersPage() {
  const local = isLocalDataMode();
  const rosters = getAllWeekData().flatMap(week => week.documents.filter(d => d.documentType === "roster").map(d => ({
    documentId: d.id, weekId: week.id, weekStarting: week.weekStarting, filename: d.filename,
    proposals: (week.rosterEstimates ?? []).filter(row => row.sourceDocument === d.filename).length
  })));
  return <section className="space-y-5">
    <div className="page-heading"><p className="eyebrow">Planned evidence</p><h1>Rosters</h1><p>Review weekly plans beside their source images, resolve names, or extract remaining images. Plans never become actual hours.</p></div>
    <RosterBatchClient initialJob={local ? getRosterBatch() : null} readOnly={!local} rosters={rosters} />
  </section>;
}
