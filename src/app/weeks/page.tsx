import { getWeeks } from "@/lib/week-data";
import { isLocalDataMode } from "@/lib/data-mode";
import { CreateManualWeekForm } from "@/components/WeekListClient";
import { WeeksCalendar } from "@/components/WeeksCalendar";
import { WeeksYear } from "@/components/WeeksYear";
import { isCalendarMonth, isCalendarYear } from "@/lib/week-calendar";
import { WeekSyncStatus } from "@/components/SyncStatus";
import { publishedId } from "@/lib/sync/projection";

export const dynamic = "force-dynamic";

function weekRange(weekStarting: string) {
  const start = new Date(`${weekStarting}T00:00:00`);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const formatter = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short" });
  return `${formatter.format(start)} - ${formatter.format(end)}`;
}

export default async function WeeksPage({ searchParams }: { searchParams: Promise<{ view?: string; month?: string; year?: string }> }) {
  const weeks = getWeeks();
  const local = isLocalDataMode();
  const query = await searchParams;
  const calendar = query.view === "calendar";
  const yearly = query.view === "year";
  const ready = query.view === "ready";
  const listedWeeks = ready ? weeks.filter(week => week.reviewCounts.actual || week.reviewCounts.planned) : weeks;
  const month = query.month && isCalendarMonth(query.month) ? query.month : weeks[0]?.weekStarting.slice(0, 7) || new Date().toISOString().slice(0, 7);
  const year = query.year && isCalendarYear(query.year) ? query.year : month.slice(0, 4);
  const calendarMonth = yearly ? `${year}-${month.slice(5, 7)}` : month;
  return (
    <section className="space-y-6">
      <div className="page-heading">
        <p className="eyebrow">Weekly records</p>
        <h1>Weeks</h1>
        <p>Choose a week to review its source documents, confirmed actual hours, and comparison.</p>
      </div>
      <CreateManualWeekForm readOnly={!local} />
      <div className="weeks-view-toolbar">
        <p><strong>{weeks.length}</strong> recorded week{weeks.length === 1 ? "" : "s"}<span> · Browse your daily sheets</span></p>
        <nav className="weeks-view-switch" aria-label="Weeks view">
          <a aria-current={!calendar && !yearly && !ready ? "page" : undefined} href={`/weeks?view=list&month=${calendarMonth}&year=${year}`}><span aria-hidden="true">☰</span> List</a>
          <a aria-current={ready ? "page" : undefined} href={`/weeks?view=ready&month=${calendarMonth}&year=${year}`}>Ready to review</a>
          <a aria-current={calendar ? "page" : undefined} href={`/weeks?view=calendar&month=${calendarMonth}`}><span aria-hidden="true">▦</span> Calendar</a>
          <a aria-current={yearly ? "page" : undefined} href={`/weeks?view=year&year=${year}&month=${month}`}><span aria-hidden="true">▤</span> Year</a>
        </nav>
      </div>
      {yearly ? <WeeksYear weeks={weeks} year={year} /> : calendar ? <WeeksCalendar weeks={weeks} month={month} /> : <>
      <div className="weeks-list">
        {listedWeeks.length === 0 ? <div className="empty-state">{ready ? "No weeks have actual or planned entries ready to review." : "No local week loaded."}</div> : null}
        {listedWeeks.map((week) => (
          <article className="week-card" aria-label={`Week starting ${week.weekStarting}`} key={week.id}>
            <div className="week-card-main">
              <div>
                <p className="eyebrow">{weekRange(week.weekStarting)}</p>
                <h2><a className="hover:underline" href={`/weeks/${week.id}`}>Week starting {week.weekStarting}</a></h2>
                <p className={week.missingDailySheetDates.length === 0 ? "week-coverage complete" : "week-coverage"}>{week.missingDailySheetDates.length === 0 ? "All daily sheets loaded" : `${week.missingDailySheetDates.length} daily sheet${week.missingDailySheetDates.length === 1 ? "" : "s"} still missing`}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={week.needsReview ? "week-status" : "week-status ready"}>{week.needsReview ? "Needs review" : "No pending review"}</span>
                {local && <WeekSyncStatus id={publishedId("week", week.id)} />}
              </div>
            </div>
            <div className="week-card-footer">
              <div className="week-metrics">
                <span><strong>{7 - week.missingDailySheetDates.length}/7</strong> sheets</span>
                <span><strong>{week.documents}</strong> documents</span>
                <a className="underline" href={`/weeks/${week.id}/review?queue=actual`}><strong>{week.reviewCounts.actual}</strong> actual {week.reviewCounts.actual === 1 ? "shift" : "shifts"} awaiting review</a>
                <a className="underline" href={`/weeks/${week.id}/review?queue=planned`}><strong>{week.reviewCounts.planned}</strong> planned roster {week.reviewCounts.planned === 1 ? "entry" : "entries"} awaiting review</a>
                {week.reviewCounts.questions > 0 ? <a className="underline" href={`/weeks/${week.id}/review?queue=questions`}><strong>{week.reviewCounts.questions}</strong> open {week.reviewCounts.questions === 1 ? "question" : "questions"}</a> : null}
                {week.reviewCounts.other > 0 ? <a className="underline" href={`/weeks/${week.id}/review?queue=other`}><strong>{week.reviewCounts.other}</strong> other review {week.reviewCounts.other === 1 ? "item" : "items"}</a> : null}
                {week.discrepancies > 0 ? <span className="needs-attention"><strong>{week.discrepancies}</strong> differences</span> : null}
              </div>
              <a className="open-week hover:underline" href={`/weeks/${week.id}`}>Open week <span aria-hidden="true">&rarr;</span></a>
            </div>
          </article>
        ))}
      </div>
      </>}
    </section>
  );
}
