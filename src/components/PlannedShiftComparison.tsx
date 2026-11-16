import { comparePlannedAndActual, summarisePlannedComparison } from "@/domain/reconciliation/planned";
import { formatDuration } from "@/domain/reconciliation";
import type { LocalWeek } from "@/lib/week-data";

function duration(minutes: number | null) {
  return minutes == null ? "Not available" : formatDuration(minutes);
}

function difference(minutes: number | null) {
  return minutes == null ? "Not comparable yet" : `${minutes > 0 ? "+" : ""}${formatDuration(minutes)}`;
}

export function PlannedShiftComparison({ week }: { week: LocalWeek }) {
  const days = comparePlannedAndActual(week);
  const employees = summarisePlannedComparison(days);
  return <section aria-labelledby="planned-comparison-heading" className="space-y-4 rounded-lg border bg-white p-4">
    <div>
      <h2 className="text-xl font-semibold" id="planned-comparison-heading">Planned vs confirmed hours</h2>
      <p className="mt-1 text-sm text-stone-600">Difference = confirmed actual − reviewed planned hours. Positive means more time worked than planned; negative means less. This is not a payroll difference.</p>
    </div>
    <p className="rounded bg-amber-50 p-3 text-sm text-amber-950">Subtotals cover loaded, reviewed rows only—not necessarily the whole week. Differences use only matching employee/day records with complete reviewed times and breaks. Missing actual records are not zero hours. Unreviewed proposals, unknown breaks and competing roster versions are excluded.</p>
    {!days.length ? <p className="text-sm text-stone-600">No planned or actual rows yet. The roster images below can be transcribed into planned proposals, separately from actual hours.</p> : <>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Weekly recorded subtotals and matched-day differences by employee</caption>
          <thead className="bg-stone-100"><tr><th className="p-2">Employee</th><th className="p-2">Reviewed planned subtotal</th><th className="p-2">Confirmed actual subtotal</th><th className="p-2">Matched-day difference</th><th className="p-2">Coverage</th></tr></thead>
          <tbody>{employees.map(e => <tr className="border-t" key={e.employeeId}><td className="p-2 font-medium">{e.employeeName}</td><td className="p-2">{duration(e.plannedMinutes)}</td><td className="p-2">{duration(e.actualMinutes)}</td><td className="p-2 font-medium">{difference(e.differenceMinutes)}</td><td className="p-2">{e.comparableDays}/{e.recordedDays} recorded days comparable{e.comparableDays < e.recordedDays ? " · incomplete" : " · loaded records only"}</td></tr>)}</tbody>
        </table>
      </div>
      <details>
        <summary className="cursor-pointer font-medium">Daily planned shifts and differences ({days.length} employee-days)</summary>
        <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="bg-stone-100"><tr><th className="p-2">Employee / date</th><th className="p-2">Planned shifts</th><th className="p-2">Reviewed planned</th><th className="p-2">Confirmed actual</th><th className="p-2">Difference</th><th className="p-2">Needs attention</th></tr></thead>
          <tbody>{days.map(d => <tr className="border-t" key={`${d.employeeId}-${d.date}`}><td className="p-2">{d.employeeName}<br />{d.date}</td><td className="p-2">{d.scheduled.length ? d.scheduled.map((s, i) => <div key={i}>{s}</div>) : "Not available"}</td><td className="p-2">{duration(d.plannedMinutes)}</td><td className="p-2">{duration(d.actualMinutes)}</td><td className="p-2">{difference(d.differenceMinutes)}</td><td className="p-2 text-amber-900">{d.warnings.join("; ") || "Comparable loaded records"}</td></tr>)}</tbody>
        </table></div>
      </details>
    </>}
  </section>;
}
