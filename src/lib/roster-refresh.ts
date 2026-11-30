import type { LocalWeek } from "./week-data";

type Estimate = NonNullable<LocalWeek["rosterEstimates"]>[number];

export function rosterDayKey(row: { employeeId: string; date: string }) {
  return `${row.employeeId}|${row.date}`;
}

/** Protect a whole split-shift day when any of its proposals has been reviewed
 * or changed while OCR was running. Never add a second version beside it. */
export function protectRosterRefresh(baseline: Estimate[], current: Estimate[], filename: string) {
  const before = new Map(baseline.map(row => [row.id, row]));
  const protectedDays = new Set(current.filter(row => row.sourceDocument === filename && (
    row.status !== "extracted" || row.weeklyReviewHistory?.length || row.id.startsWith("roster-vision-") || !before.has(row.id) || JSON.stringify(before.get(row.id)) !== JSON.stringify(row)
  )).map(rosterDayKey));
  return {
    protectedDays,
    retained: current.filter(row => row.sourceDocument !== filename || protectedDays.has(rosterDayKey(row)))
  };
}
