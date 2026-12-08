import type { LocalWeek } from "@/lib/week-data";
import { confirmedWorkedMinutes } from "./calculations";
import { normaliseTime, parseClockMinutes } from "./time";
import { comparePlannedAndActual } from "./planned";

export type InsightBasis = "actual" | "planned";
export type InsightPeriod = "all" | "month" | "three_months" | "week";
type Interval = [number, number];
type RecordShift = { employeeId: string; employeeName: string; date: string; startTime: string; finishTime: string };
const DAY = 86_400_000;
export const weekdayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function isInsightDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function mondayOf(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}

export function insightRange(period: InsightPeriod, month: string, asOf: string, weekStarting?: string) {
  if (period === "week") {
    const from = weekStarting && isInsightDate(weekStarting) ? weekStarting : mondayOf(asOf);
    const sunday = new Date(Date.parse(`${from}T00:00:00Z`) + 6 * DAY).toISOString().slice(0, 10);
    return { from, to: sunday < asOf ? sunday : asOf };
  }
  if (period === "month") {
    const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : asOf.slice(0, 7);
    const [year, m] = valid.split("-").map(Number);
    return { from: `${valid}-01`, to: [new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10), asOf].sort()[0] };
  }
  if (period === "three_months") {
    const end = new Date(`${asOf}T00:00:00Z`);
    const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 3, 1));
    const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    start.setUTCDate(Math.min(end.getUTCDate(), lastDay));
    return { from: start.toISOString().slice(0, 10), to: asOf };
  }
  return { from: "0001-01-01", to: asOf };
}

export function mergeClockIntervals(intervals: Interval[]): Interval[] {
  const merged: Interval[] = [];
  for (const [start, finish] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (finish <= start) continue;
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], finish);
    else merged.push([start, finish]);
  }
  return merged;
}

function overlap(a: Interval[], b: Interval[]) {
  let minutes = 0;
  for (const x of a) for (const y of b) minutes += Math.max(0, Math.min(x[1], y[1]) - Math.max(x[0], y[0]));
  return minutes;
}

function eligibleShifts(weeks: LocalWeek[], basis: InsightBasis): RecordShift[] {
  return weeks.flatMap(week => {
    if (basis === "actual") return week.shifts.filter(s => !s.uncertainFields?.length && !week.reviewItems.some(item => item.employeeName === s.employeeName && item.reviewType !== "paid_hours") && (confirmedWorkedMinutes(s) ?? 0) > 0 && s.startTime && s.finishTime) as RecordShift[];
    const comparable = new Set(comparePlannedAndActual(week).filter(d => (d.plannedMinutes ?? 0) > 0).map(d => `${d.employeeId}|${d.date}`));
    return (week.rosterEstimates ?? []).filter(s => comparable.has(`${s.employeeId}|${s.date}`));
  });
}

export function buildShiftInsights(weeks: LocalWeek[], options: { basis: InsightBasis; period: InsightPeriod; month: string; asOf: string; weekStarting?: string }) {
  const range = insightRange(options.period, options.month, options.asOf, options.weekStarting);
  const eligible = eligibleShifts(weeks, options.basis).filter(s => isInsightDate(s.date) && s.date <= options.asOf).map(s => ({
    ...s, startTime: normaliseTime(s.startTime)!, finishTime: normaliseTime(s.finishTime)!
  }));
  // Identical evidence must not double-count days, patterns or overlap.
  const unique = [...new Map(eligible.map(s => [`${s.employeeId}|${s.date}|${s.startTime}|${s.finishTime}`, s])).values()];
  const shifts = unique.filter(s => s.date >= range.from && s.date <= range.to);
  const names = new Map(weeks.flatMap(w => w.employees.map(e => [e.id, e.displayName] as const)));
  for (const s of unique) names.set(s.employeeId, s.employeeName);
  const raw = weeks.flatMap(w => options.basis === "actual" ? w.shifts.filter(s => s.status !== "dismissed") : w.rosterEstimates ?? []).filter(s => s.date >= range.from && s.date <= range.to);
  const eligibleKeys = new Set(shifts.map(s => `${s.employeeId}|${s.date}|${s.startTime}|${s.finishTime}`));
  const excluded = raw.filter(s => (s.status !== "confirmed" && s.status !== "manually_entered") || s.breakMinutes == null || ("uncertainFields" in s && Boolean(s.uncertainFields?.length)) || !eligibleKeys.has(`${s.employeeId}|${s.date}|${normaliseTime(s.startTime ?? "")}|${normaliseTime(s.finishTime ?? "")}`)).length;
  const days = new Map<string, Map<string, Interval[]>>();
  for (const shift of unique) {
    const start = parseClockMinutes(shift.startTime), finish = parseClockMinutes(shift.finishTime);
    if (start == null || finish == null || start === finish) continue;
    let cursor = start;
    const end = finish < start ? finish + 1440 : finish;
    for (let offset = 0; cursor < end; offset++) {
      const date = new Date(Date.parse(`${shift.date}T00:00:00Z`) + offset * DAY).toISOString().slice(0, 10);
      const stop = Math.min(end, (offset + 1) * 1440);
      if (date >= range.from && date <= range.to) {
        const people = days.get(date) ?? new Map<string, Interval[]>();
        people.set(shift.employeeId, [...people.get(shift.employeeId) ?? [], [cursor - offset * 1440, stop - offset * 1440]]);
        days.set(date, people);
      }
      cursor = stop;
    }
  }
  const pairs = new Map<string, { employeeIds: [string, string]; employeeNames: [string, string]; sharedDays: number; overlapMinutes: number }>();
  const daily = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, people]) => {
    const ids = [...people.keys()].sort();
    for (const id of ids) people.set(id, mergeClockIntervals(people.get(id)!));
    for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) {
      const shared = overlap(people.get(ids[a])!, people.get(ids[b])!);
      if (shared <= 0) continue;
      const key = `${ids[a]}|${ids[b]}`;
      const pair = pairs.get(key) ?? { employeeIds: [ids[a], ids[b]], employeeNames: [names.get(ids[a]) ?? ids[a], names.get(ids[b]) ?? ids[b]], sharedDays: 0, overlapMinutes: 0 };
      pair.sharedDays++; pair.overlapMinutes += shared; pairs.set(key, pair);
    }
    const events = [...people.values()].flatMap(intervals => intervals.flatMap(([start, finish]) => [[start, 1], [finish, -1]]));
    let current = 0, peak = 0;
    for (const [, delta] of events.sort((a, b) => a[0] - b[0] || a[1] - b[1])) { current += delta; peak = Math.max(peak, current); }
    return { date, weekday: (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7, headcount: ids.length, peak, employeeNames: ids.map(id => names.get(id) ?? id) };
  });
  const staffing = weekdayNames.map((name, index) => {
    const observed = daily.filter(d => d.weekday === index);
    return { name, observedDays: observed.length, min: observed.length ? Math.min(...observed.map(d => d.headcount)) : null, max: observed.length ? Math.max(...observed.map(d => d.headcount)) : null, totalPeopleDays: observed.reduce((sum, d) => sum + d.headcount, 0) };
  });
  const nextMonday = new Date(Date.parse(`${mondayOf(options.asOf)}T00:00:00Z`) + 7 * DAY);
  const people = [...names].map(([employeeId, employeeName]) => {
    const all = unique.filter(s => s.employeeId === employeeId).sort((a, b) => a.date.localeCompare(b.date));
    const recorded = shifts.filter(s => s.employeeId === employeeId);
    const observedWeeks = new Set(recorded.map(s => mondayOf(s.date))).size;
    const lastSeen = all.at(-1)?.date ?? null;
    const stale = !lastSeen || Date.parse(`${options.asOf}T00:00:00Z`) - Date.parse(`${lastSeen}T00:00:00Z`) > 28 * DAY;
    const patterns = { morning: 0, afternoon: 0, evening: 0, overnight: 0 };
    for (const shift of recorded) {
      const start = parseClockMinutes(shift.startTime)!;
      if (start >= 5 * 60 && start < 12 * 60) patterns.morning++; else if (start >= 12 * 60 && start < 16 * 60) patterns.afternoon++; else patterns.evening++;
      if (shift.finishTime < shift.startTime) patterns.overnight++;
    }
    const likely = weekdayNames.map((name, index) => {
      const entries = recorded.filter(s => (new Date(`${s.date}T00:00:00Z`).getUTCDay() + 6) % 7 === index);
      const dates = new Set(entries.map(s => s.date));
      const clockPatterns = new Map<string, number>();
      for (const date of dates) {
        const pattern = entries.filter(s => s.date === date).sort((a, b) => a.startTime.localeCompare(b.startTime)).map(s => `${s.startTime}–${s.finishTime}`).join(" / ");
        clockPatterns.set(pattern, (clockPatterns.get(pattern) ?? 0) + 1);
      }
      const supported = !stale && observedWeeks >= 3 && dates.size >= 3;
      const modal = [...clockPatterns].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      return {
        name, date: new Date(nextMonday.getTime() + index * DAY).toISOString().slice(0, 10),
        occurrences: dates.size, observedWeeks, frequencyPercent: supported ? Math.round(dates.size * 100 / observedWeeks) : null,
        typicalTimes: supported && modal && modal[1] >= 2 ? modal[0] : null,
        reason: stale ? "No reviewed record in the last 28 days; no current prediction." : !supported ? "At least three observed weeks and three occurrences are required." : "Historical frequency among observed weeks—not a guaranteed shift or availability."
      };
    });
    return { employeeId, employeeName, firstSeen: all[0]?.date ?? null, lastSeen, recordedDays: new Set(recorded.map(s => s.date)).size, observedWeeks, patterns, likely };
  }).sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  return { range, excluded, daily, staffing, people, pairs: [...pairs.values()].sort((a, b) => b.sharedDays - a.sharedDays || b.overlapMinutes - a.overlapMinutes || a.employeeNames[0].localeCompare(b.employeeNames[0])) };
}
