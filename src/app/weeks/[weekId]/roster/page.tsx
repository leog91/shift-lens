import { getWeekData } from "@/lib/week-data";
import { isLocalDataMode } from "@/lib/data-mode";
import { RosterWorkspaceClient } from "@/components/RosterWorkspaceClient";
import { getRosterCheckpoint, unmatchedRosterNames } from "@/lib/roster-extraction-state";

export default async function RosterPage({ params, searchParams }: { params: Promise<{ weekId: string }>; searchParams: Promise<{ employee?: string }> }) {
  const { weekId } = await params;
  const week = getWeekData(weekId);
  const rosterDocuments = week.documents.filter((document) => document.documentType === "roster");
  const query = await searchParams;
  const employeeFilter = week.employees.some(e => e.id === query.employee) ? query.employee! : "";
  const local = isLocalDataMode();
  const unresolved = Object.fromEntries(rosterDocuments.map(d => [d.id, unmatchedRosterNames(d.qualityWarnings, local ? getRosterCheckpoint(d.id) : null)]));
  return (
    <section className="space-y-4">
      <h1 className="text-3xl font-bold">Planned shifts</h1>
      <p className="text-stone-600">Weekly roster plans, separate from confirmed actual hours. Planned rows never overwrite handwritten sheet values.</p>
      <RosterWorkspaceClient week={week} readOnly={!local} employeeFilter={employeeFilter} unresolved={unresolved} />
    </section>
  );
}
