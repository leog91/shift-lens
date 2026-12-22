import { totalPaidMinutes } from "@/domain/reconciliation";
import { confirmedWorkedMinutes } from "./confirmed-hours";
import { outstandingActualFields, reviewDocument, reviewEntries, reviewFields, reviewFilter } from "./weekly-review";
import type { LocalWeek } from "./week-data";

type ConfirmedDay = { date: string; minutes: number; weekIds: Set<string>; sources: Map<string, string> };
type RosterDay = { date: string; reviewed: boolean; weekId: string };

export function employeeHoursReview(weeks: LocalWeek[], employeeId: string) {
  const confirmed = new Map<string, ConfirmedDay>();
  const roster = new Map<string, RosterDay>();
  const sheets = new Map<string, string>();
  const partial = [];
  const evidence = [];
  const payroll = [];
  const dismissedDates = new Set<string>();

  for (const week of weeks) {
    for (const doc of week.documents) {
      if (doc.documentType === "daily_sheet" && doc.documentDate && !sheets.has(doc.documentDate)) sheets.set(doc.documentDate, week.id);
    }

    const shifts = week.shifts.filter(shift => shift.employeeId === employeeId);
    let workedMinutes: number | null = null;
    for (const shift of shifts) {
      if (shift.status === "dismissed") dismissedDates.add(shift.date);
      const minutes = confirmedWorkedMinutes(shift);
      if (minutes == null) continue;
      workedMinutes = (workedMinutes ?? 0) + minutes;
      const day = confirmed.get(shift.date) ?? { date: shift.date, minutes: 0, weekIds: new Set<string>(), sources: new Map<string, string>() };
      day.minutes += minutes;
      day.weekIds.add(week.id);
      const source = reviewDocument(week, { kind: "actual", row: shift });
      if (source) day.sources.set(source.path, source.filename);
      confirmed.set(shift.date, day);
    }

    const entries = new Map(reviewEntries({ shifts }).map(entry => [entry.row.id, entry]));
    for (const row of shifts) {
      if (row.status === "dismissed") continue;
      const entry = entries.get(row.id);
      if (!entry && !row.uncertainFields?.length) continue;
      partial.push({
        date: row.date, weekId: week.id, rowId: row.id, queue: entry ? reviewFilter(entry) : null,
        fields: outstandingActualFields(row).map(field => reviewFields[field]),
        otherFields: row.uncertainFields?.some(field => !(field in reviewFields)) ?? false
      });
    }

    for (const assignment of week.photoAssignments) {
      if (assignment.documentType === "unknown" && assignment.employeeId === employeeId) evidence.push(assignment);
    }

    for (const plan of week.rosterEstimates ?? []) {
      if (plan.employeeId !== employeeId) continue;
      const reviewed = plan.status !== "extracted";
      const previous = roster.get(plan.date);
      if (!previous || (reviewed && !previous.reviewed)) roster.set(plan.date, { date: plan.date, weekId: week.id, reviewed });
    }

    const paid = week.payroll.find(entry => entry.employeeId === employeeId);
    if (paid) {
      const paidMinutes = totalPaidMinutes(paid);
      const reviewPending = week.reviewItems.some(item => item.reviewType === "paid_hours" && item.employeeName === paid.employeeName);
      payroll.push({
        weekId: week.id, weekStarting: week.weekStarting, paidMinutes, workedMinutes,
        difference: workedMinutes == null ? null : workedMinutes - paidMinutes,
        verified: paid.verified === true && !reviewPending, reviewPending
      });
    }
  }

  const months = new Map<string, { month: string; minutes: number; days: ConfirmedDay[] }>();
  for (const day of [...confirmed.values()].sort((a, b) => b.date.localeCompare(a.date))) {
    const month = day.date.slice(0, 7);
    const group = months.get(month) ?? { month, minutes: 0, days: [] };
    group.minutes += day.minutes;
    group.days.push(day);
    months.set(month, group);
  }

  const gaps = [...roster.values()].filter(day => !confirmed.has(day.date))
    .map(day => ({ ...day, sheetWeekId: sheets.get(day.date), previouslyDismissed: dismissedDates.has(day.date) }))
    .sort((a, b) => Number(b.reviewed) - Number(a.reviewed) || b.date.localeCompare(a.date));
  return {
    months: [...months.values()],
    gaps,
    partial: partial.sort((a, b) => b.date.localeCompare(a.date)),
    evidence: evidence.sort((a, b) => (b.documentDate ?? b.weekStarting).localeCompare(a.documentDate ?? a.weekStarting)),
    payroll: payroll.sort((a, b) => b.weekStarting.localeCompare(a.weekStarting))
  };
}
