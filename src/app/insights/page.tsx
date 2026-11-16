import Link from "next/link";
import { getAllWeekData } from "@/lib/week-data";
import { buildShiftInsights, type InsightBasis, type InsightPeriod, weekdayNames } from "@/domain/reconciliation/shift-insights";
import { missingSheetMessages } from "@/lib/missing-sheets-message";
import { MissingSheetsExport } from "@/components/MissingSheetsExport";
import { CoworkerInsightsTable, EmployeePatternsTable } from "@/components/SortableInsightTables";

export const dynamic = "force-dynamic";
type Query = { basis?: string; period?: string; month?: string; employee?: string; weekday?: string; requestWeek?: string };

export default async function ShiftInsightsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const weeks = getAllWeekData();
  const asOf = new Date().toISOString().slice(0, 10);
  const basis: InsightBasis = query.basis === "planned" ? "planned" : "actual";
  const period: InsightPeriod = query.period === "all" ? "all" : query.period === "month" ? "month" : "three_months";
  const month = query.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month) ? query.month : asOf.slice(0, 7);
  const insights = buildShiftInsights(weeks, { basis, period, month, asOf });
  const employee = insights.people.some(p => p.employeeId === query.employee) ? query.employee! : "";
  const weekday = query.weekday && /^[0-6]$/.test(query.weekday) ? Number(query.weekday) : null;
  const people = insights.people.filter(p => !employee || p.employeeId === employee);
  const pairs = insights.pairs.filter(p => !employee || p.employeeIds.includes(employee));
  const daily = insights.daily.filter(d => weekday == null || d.weekday === weekday).reverse();
  const yesterday = new Date(Date.parse(`${asOf}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const requestWeeks = query.requestWeek ? weeks.filter(w => w.id === query.requestWeek) : weeks;
  const missing = missingSheetMessages(requestWeeks, insights.range.from, insights.range.to, yesterday);
  return <section className="space-y-6">
    <div className="page-heading"><p className="eyebrow">Recorded patterns, not employment assumptions</p><h1>Shift insights</h1><p>See who shares overlapping shifts, typical start times, daily staffing and historical patterns. Forecasts never create shifts or count as confirmed hours.</p></div>
    <form className="grid gap-3 rounded-lg border bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
      <label className="text-sm">Data source<select aria-label="Insights data source" className="mt-1 block w-full rounded border p-2" name="basis" defaultValue={basis}><option value="actual">Confirmed actual shifts</option><option value="planned">Reviewed planned shifts</option></select></label>
      <label className="text-sm">Period<select aria-label="Insights period" className="mt-1 block w-full rounded border p-2" name="period" defaultValue={period}><option value="three_months">Last three months</option><option value="month">Selected month</option><option value="all">All recorded time</option></select></label>
      <label className="text-sm">Month<input aria-label="Insights month" className="mt-1 block w-full rounded border p-2" name="month" type="month" defaultValue={month} /></label>
      <label className="text-sm">Employee<select aria-label="Insights employee" className="mt-1 block w-full rounded border p-2" name="employee" defaultValue={employee}><option value="">All employees</option>{insights.people.map(p => <option key={p.employeeId} value={p.employeeId}>{p.employeeName}</option>)}</select></label>
      <label className="text-sm">Daily staffing weekday<select aria-label="Staffing weekday" className="mt-1 block w-full rounded border p-2" name="weekday" defaultValue={weekday ?? ""}><option value="">Every day</option>{weekdayNames.map((name, index) => <option key={name} value={index}>{name}</option>)}</select></label>
      <label className="text-sm">WhatsApp request scope<select aria-label="Missing sheets request week" className="mt-1 block w-full rounded border p-2" name="requestWeek" defaultValue={query.requestWeek ?? ""}><option value="">All loaded weeks in period</option>{weeks.filter(w => w.weekStarting).map(w => <option key={w.id} value={w.id}>Week of {w.weekStarting}</option>)}</select></label>
      <button className="button-primary justify-self-start" type="submit">Apply insight filters</button>
    </form>
    <p role="status" className="rounded bg-amber-50 p-3 text-sm text-amber-950"><strong>{basis === "actual" ? "Confirmed actual" : "Reviewed planned"} records only.</strong> {period === "all" ? "All recorded time" : `${insights.range.from} to ${insights.range.to}`}. {insights.excluded} unreviewed/incomplete rows excluded. Missing records are not zero staff or evidence that somebody left. Planned and actual data are never mixed.</p>

    <section className="space-y-3 rounded-lg border bg-white p-4" aria-labelledby="coworkers-heading">
      <h2 className="text-xl font-semibold" id="coworkers-heading">Who shares the most shifts?</h2>
      <p className="text-sm text-stone-600">Ranked by calendar days with overlapping clock times, not merely being listed on the same day. Overlap is before breaks because break timing is unknown; it is not an exact measure of time worked together. Split shifts and duplicate evidence are merged before counting.</p>
      {!pairs.length ? <p>No overlapping reviewed records in this selection. There may be missing or unreviewed data.</p> : <CoworkerInsightsTable pairs={pairs} />}
    </section>

    <section className="space-y-3 rounded-lg border bg-white p-4" aria-labelledby="patterns-heading">
      <h2 className="text-xl font-semibold" id="patterns-heading">Morning / evening patterns and recorded history</h2>
      <p className="text-sm text-stone-600">Shift starts 05:00–11:59 = morning; 12:00–15:59 = afternoon; 16:00 onward or before 05:00 = evening/night. Overnight is an additional flag. Counts are distinct recorded shift segments. First/last seen refer to reviewed evidence, not employment start/end dates.</p>
      <p className="text-sm text-stone-600">Click a column heading to sort; click again to reverse the order. Unknown dates stay at the bottom.</p>
      <EmployeePatternsTable people={people} />
    </section>

    <section className="space-y-3 rounded-lg border bg-white p-4" aria-labelledby="staffing-heading">
      <h2 className="text-xl font-semibold" id="staffing-heading">How many people each day?</h2>
      <p className="text-sm text-stone-600">Staffing stays business-wide even when an employee filter is selected. These are counts of recorded people, not guaranteed complete staffing. Only observed dates are included in weekday averages. Missing dates are unknown, not empty shifts. Overnight clock intervals are split across calendar dates; peak overlap is before breaks.</p>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-stone-100"><tr><th className="p-2">Weekday</th><th className="p-2">Observed dates</th><th className="p-2">People per observed day</th><th className="p-2">Range</th></tr></thead><tbody>{insights.staffing.filter((_, index) => weekday == null || index === weekday).map(day => <tr key={day.name} className="border-t"><td className="p-2">{day.name}</td><td className="p-2">{day.observedDays}</td><td className="p-2">{day.observedDays ? (day.totalPeopleDays / day.observedDays).toFixed(1) : "Unknown"}</td><td className="p-2">{day.min == null ? "Unknown" : `${day.min}–${day.max}`}</td></tr>)}</tbody></table></div>
      <details><summary className="cursor-pointer font-medium">Recorded daily staffing ({daily.length} dates)</summary><ul className="mt-2 space-y-2 text-sm">{daily.map(day => <li className="rounded border p-2" key={day.date}><strong>{day.date} ({weekdayNames[day.weekday]})</strong>: {day.headcount} people; peak clock overlap {day.peak}.<br />{day.employeeNames.join(", ")}</li>)}</ul></details>
    </section>

    <section className="space-y-3 rounded-lg border bg-white p-4" aria-labelledby="possible-heading">
      <h2 className="text-xl font-semibold" id="possible-heading">Possible future shifts — historical patterns only</h2>
      <p className="rounded bg-amber-50 p-3 text-sm text-amber-950">These are not a roster, availability or a promise of work. Frequencies use weeks in which that person has a reviewed record, so newer people are not compared against periods before their first record. Missing weeks stay unknown. At least three observed weeks and three occurrences are required. No current prediction is shown after 28 days without reviewed evidence; this does not mean the person quit.</p>
      {people.map(person => <details className="rounded border p-3" key={person.employeeId}><summary className="cursor-pointer font-medium">{person.employeeName} — {person.observedWeeks} observed weeks</summary><ul className="mt-2 space-y-2 text-sm">{person.likely.map(day => <li key={day.name}><strong>{day.name} {day.date}</strong>: {day.frequencyPercent == null ? day.reason : `${day.frequencyPercent}% historical frequency (${day.occurrences}/${day.observedWeeks} observed weeks). Most frequent clock pattern: ${day.typicalTimes ?? "varied / unknown"}.`} {day.frequencyPercent != null ? "Needs manager confirmation; no shift has been created." : ""}</li>)}</ul></details>)}
    </section>

    <MissingSheetsExport key={`${insights.range.from}-${insights.range.to}-${query.requestWeek ?? ""}`} messages={missing.messages} missingDays={missing.missingDays} />
    <p className="text-sm text-stone-600">Need more reviewed data? <Link href="/rosters" className="text-blue-800 underline">Open roster review and batch progress</Link>.</p>
  </section>;
}
