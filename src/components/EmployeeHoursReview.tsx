import Link from "next/link";
import { formatDuration } from "@/domain/reconciliation";
import { documentUrl } from "@/lib/document-url";
import type { employeeHoursReview } from "@/lib/employee-hours-review";

type Review = ReturnType<typeof employeeHoursReview>;
const monthFormat = new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });

function weekPath(weekId: string) {
  return `/weeks/${encodeURIComponent(weekId)}`;
}

function RosterDates({ dates, employeeId }: { dates: Review["gaps"]; employeeId: string }) {
  return <ul className="divide-y">
    {dates.map(day => <li className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2" key={day.date}>
      <strong>{day.date}</strong>
      {day.sheetWeekId
        ? <Link className="underline" href={`${weekPath(day.sheetWeekId)}/actual?date=${day.date}`}>Check daily sheet</Link>
        : <span className="text-stone-600">No daily sheet assigned</span>}
      {day.previouslyDismissed && <span className="text-stone-600">Previously dismissed actual entry</span>}
      <Link className="underline" href={`${weekPath(day.weekId)}/roster?employee=${encodeURIComponent(employeeId)}`}>Open roster</Link>
    </li>)}
  </ul>;
}

export function EmployeeHoursReview({ review, employeeId }: { review: Review; employeeId: string }) {
  const { months, gaps, partial, evidence, payroll } = review;
  const reviewed = gaps.filter(day => day.reviewed);
  const proposed = gaps.filter(day => !day.reviewed);

  return <section aria-labelledby="employee-evidence-heading" className="space-y-5">
    <div>
      <h2 className="text-2xl font-semibold" id="employee-evidence-heading">Hours and missing evidence</h2>
      <p className="text-sm text-stone-600">Find confirmed days, incomplete evidence, and roster dates to check.</p>
    </div>

    <section aria-labelledby="employee-partial-heading" className="space-y-2 rounded border bg-white p-4">
      <h3 className="font-semibold" id="employee-partial-heading">Partial evidence</h3>
      {partial.length || evidence.length ? <ul className="divide-y">
        {partial.map(item => <li className="py-2" key={`${item.weekId}:${item.rowId}`}>
          <Link className="font-medium underline" href={item.queue
            ? `${weekPath(item.weekId)}/review?queue=${item.queue}&row=${encodeURIComponent(item.rowId)}`
            : `${weekPath(item.weekId)}/actual?date=${item.date}`}>{item.date} · Review actual shift</Link>
          <p className="text-sm text-stone-600">{item.fields.length ? `Check: ${item.fields.join(", ")}.${item.otherFields ? " Other fields also need review." : ""}` : "Check the shift against its source."}</p>
        </li>)}
        {evidence.map(item => <li className="py-2" key={item.path}>
          <a className="font-medium underline" href={documentUrl(item.path)} target="_blank" rel="noreferrer">Open evidence · {item.documentDate ?? `Week of ${item.weekStarting} (date unconfirmed)`}</a>
          <p className="text-sm text-stone-600">{item.note ?? "Check the original before recording worked hours."}</p>
        </li>)}
      </ul> : <p className="text-sm text-stone-600">No actual shifts awaiting review or partial photos linked to this employee.</p>}
    </section>

    <section aria-labelledby="employee-gaps-heading" className="space-y-2 rounded border bg-white p-4">
      <h3 className="font-semibold" id="employee-gaps-heading">Roster dates without confirmed hours</h3>
      <p className="text-sm text-stone-600">Roster entries are leads to check. They don’t establish that a shift was worked.</p>
      {gaps.length ? <>
        {reviewed.length > 0 && <details open>
          <summary className="cursor-pointer font-medium">Reviewed or manually entered roster ({reviewed.length})</summary>
          <RosterDates dates={reviewed} employeeId={employeeId} />
        </details>}
        {proposed.length > 0 && <details>
          <summary className="cursor-pointer font-medium">OCR roster proposals ({proposed.length})</summary>
          <RosterDates dates={proposed} employeeId={employeeId} />
        </details>}
      </> : <p className="text-sm text-stone-600">No roster shift dates without confirmed hours in the loaded records.</p>}
    </section>

    <section aria-labelledby="employee-confirmed-days-heading" className="space-y-2 rounded border bg-white p-4">
      <h3 className="font-semibold" id="employee-confirmed-days-heading">Monthly confirmed hours and days</h3>
      {months.length ? months.map(month => <details className="border-t py-2" key={month.month}>
        <summary className="cursor-pointer font-medium">{monthFormat.format(new Date(`${month.month}-01T00:00:00Z`))} · {formatDuration(month.minutes)} · {month.days.length} {month.days.length === 1 ? "day" : "days"}</summary>
        <ul className="divide-y">
          {month.days.map(day => <li className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2" key={day.date}>
            <strong>{day.date}</strong><span>{formatDuration(day.minutes)}</span>
            {[...day.weekIds].map((id, index) => <Link className="underline" key={id} href={`${weekPath(id)}/actual?date=${day.date}`}>Open actual shifts{index > 0 ? ` (${index + 1})` : ""}</Link>)}
            {[...day.sources].map(([path, filename], index) => <a className="underline" href={documentUrl(path)} key={path} title={filename} target="_blank" rel="noreferrer">Source sheet{index > 0 ? ` (${index + 1})` : ""}</a>)}
          </li>)}
        </ul>
      </details>) : <p className="text-sm text-stone-600">No confirmed days recorded.</p>}
    </section>

    <section aria-labelledby="employee-paid-review-heading" className="space-y-2 rounded border bg-white p-4">
      <h3 className="font-semibold" id="employee-paid-review-heading">Paid-hours differences</h3>
      <p className="text-sm text-stone-600">Confirmed worked subtotal minus recorded paid hours. A difference may change when more shifts are confirmed or paid hours are corrected.</p>
      {payroll.length ? <div className="overflow-x-auto"><table className="hours-table" aria-label="Paid-hours differences by week">
        <thead><tr><th>Week starting</th><th>Confirmed worked</th><th>Recorded paid</th><th>Difference</th><th>Paid-hours status</th></tr></thead>
        <tbody>{payroll.map(week => <tr key={week.weekId}>
          <td data-label="Week starting"><Link className="underline" href={`${weekPath(week.weekId)}/payroll`}>{week.weekStarting}</Link></td>
          <td data-label="Confirmed worked">{week.workedMinutes == null ? "—" : formatDuration(week.workedMinutes)}</td>
          <td data-label="Recorded paid">{formatDuration(week.paidMinutes)}</td>
          <td data-label="Difference">{week.difference == null ? "—" : `${week.difference > 0 ? "+" : ""}${formatDuration(week.difference)}`}</td>
          <td data-label="Paid-hours status">{week.reviewPending ? "Needs review" : week.verified ? "Verified" : "Unverified"}</td>
        </tr>)}</tbody>
      </table></div> : <p className="text-sm text-stone-600">No paid-hours entries recorded for this employee.</p>}
    </section>
  </section>;
}
