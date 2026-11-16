import type { LocalWeek } from "@/lib/week-data";
import { confirmedWorkedMinutes } from "./calculations";
import { workedMinutes } from "./time";

export interface PlannedDayComparison {
  employeeId: string;
  employeeName: string;
  date: string;
  scheduled: string[];
  plannedMinutes: number | null;
  actualMinutes: number | null;
  differenceMinutes: number | null;
  warnings: string[];
}

/** Compare complete, reviewed employee/day groups, never missing values as zero. */
export function comparePlannedAndActual(week: Pick<LocalWeek, "rosterEstimates" | "rosterAssignments" | "shifts">): PlannedDayComparison[] {
  const groups = new Map<string, { employeeId: string; employeeName: string; date: string }>();
  for (const row of [...(week.rosterEstimates ?? []), ...(week.rosterAssignments ?? []), ...week.shifts.filter(s => s.status !== "dismissed")]) {
    groups.set(`${row.employeeId}|${row.date}`, row);
  }
  return [...groups.values()].map(({ employeeId, employeeName, date }) => {
    const planned = (week.rosterEstimates ?? []).filter(s => s.employeeId === employeeId && s.date === date);
    const assignments = (week.rosterAssignments ?? []).filter(s => s.employeeId === employeeId && s.date === date);
    const actual = week.shifts.filter(s => s.employeeId === employeeId && s.date === date && s.status !== "dismissed");
    const warnings: string[] = [];
    const sources = new Set(planned.map(s => s.sourceDocument).filter(Boolean));
    const duplicateSlots = new Set(planned.map(s => `${s.startTime}|${s.finishTime}`)).size !== planned.length;
    const plannedValues = planned.map(s => s.status !== "extracted" && s.breakMinutes != null ? workedMinutes(s.startTime, s.finishTime, s.breakMinutes) : null);
    const actualValues = actual.map(s => s.uncertainFields?.length ? null : confirmedWorkedMinutes(s));
    if (!planned.length) warnings.push("Planned hours not available");
    if (planned.some(s => s.status === "extracted")) warnings.push("Planned proposals need review");
    if (planned.some(s => s.breakMinutes == null)) warnings.push("Planned break unknown");
    if (sources.size > 1 || duplicateSlots) warnings.push("Overlapping roster versions or duplicate shifts need review");
    if (assignments.length) warnings.push("Standby, office or stock time not specified");
    if (!actual.length) warnings.push("Actual not available");
    if (actualValues.some(m => m == null)) warnings.push("Actual rows need review");
    const plannedMinutes = planned.length && plannedValues.every(m => m != null) && !assignments.length && sources.size <= 1 && !duplicateSlots
      ? plannedValues.reduce<number>((sum, m) => sum + m!, 0) : null;
    const actualMinutes = actual.length && actualValues.every(m => m != null)
      ? actualValues.reduce<number>((sum, m) => sum + m!, 0) : null;
    if (planned.length && plannedMinutes == null && !warnings.some(w => /Planned|roster|time not/.test(w))) warnings.push("Invalid planned times");
    return {
      employeeId, employeeName, date,
      scheduled: [
        ...planned.map(s => `${s.startTime}–${s.rawFinishTime ?? s.finishTime}${s.breakMinutes == null ? " (break unknown)" : ` (${s.breakMinutes}m break)`}${s.status === "extracted" ? " · needs review" : ""}`),
        ...assignments.map(s => `${s.type}: ${s.rawValue} · time needed`)
      ],
      plannedMinutes, actualMinutes,
      differenceMinutes: plannedMinutes != null && actualMinutes != null ? actualMinutes - plannedMinutes : null,
      warnings
    };
  }).sort((a, b) => a.employeeName.localeCompare(b.employeeName) || a.date.localeCompare(b.date));
}

export function summarisePlannedComparison(days: PlannedDayComparison[]) {
  const employees = new Map<string, { employeeId: string; employeeName: string; plannedMinutes: number | null; actualMinutes: number | null; differenceMinutes: number | null; comparableDays: number; recordedDays: number }>();
  for (const day of days) {
    const total = employees.get(day.employeeId) ?? { employeeId: day.employeeId, employeeName: day.employeeName, plannedMinutes: null, actualMinutes: null, differenceMinutes: null, comparableDays: 0, recordedDays: 0 };
    if (day.plannedMinutes != null) total.plannedMinutes = (total.plannedMinutes ?? 0) + day.plannedMinutes;
    if (day.actualMinutes != null) total.actualMinutes = (total.actualMinutes ?? 0) + day.actualMinutes;
    if (day.differenceMinutes != null) {
      total.differenceMinutes = (total.differenceMinutes ?? 0) + day.differenceMinutes;
      total.comparableDays++;
    }
    total.recordedDays++;
    employees.set(day.employeeId, total);
  }
  return [...employees.values()];
}
