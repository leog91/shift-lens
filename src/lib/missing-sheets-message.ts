import type { LocalWeek } from "./week-data";
import { missingDailySheetDates } from "./week-coverage";
import { isInsightDate } from "@/domain/reconciliation/shift-insights";

export function missingSheetMessages(weeks: LocalWeek[], from: string, to: string, asOf: string) {
  const end = to < asOf ? to : asOf;
  const uploadedDates = new Set(weeks.flatMap(week => week.documents.filter(d => d.documentType === "daily_sheet" && d.documentDate).map(d => d.documentDate)));
  const grouped = new Map<string, Set<string>>();
  let undated = false;
  for (const week of weeks) {
    if (!isInsightDate(week.weekStarting)) continue;
    const missing = missingDailySheetDates(week).filter(date => date >= from && date <= end && !uploadedDates.has(date));
    if (!missing.length) continue;
    const set = grouped.get(week.weekStarting) ?? new Set<string>();
    missing.forEach(date => set.add(date));
    grouped.set(week.weekStarting, set);
    if (week.documents.some(d => d.documentType === "daily_sheet" && !d.documentDate)) undated = true;
  }
  const lines = [...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([week, dates]) => `Week of ${week}: ${[...dates].sort().join(", ")}`);
  if (!lines.length) return { missingDays: 0, messages: [] as string[], undated };
  const intro = "Hi team, could you please send photos of the daily actual-hours sheets for these dates? They are missing from my uploaded records:\n\n";
  const footer = "\n\nIf any listed day was closed or a sheet has already been sent, please let me know. Thank you!";
  const warning = undated ? "\nNote: some uploaded sheets have no readable date, so I may need help identifying them." : "";
  const messages: string[] = [];
  let body = "";
  for (const line of lines) {
    if (body && intro.length + body.length + line.length + footer.length + warning.length > 3500) { messages.push(intro + body + warning + footer); body = ""; }
    body += `${body ? "\n" : ""}${line}`;
  }
  if (body) messages.push(intro + body + warning + footer);
  return { missingDays: [...grouped.values()].reduce((sum, dates) => sum + dates.size, 0), messages, undated };
}
