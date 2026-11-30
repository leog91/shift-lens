import { reviewFields, type ReviewValues, type WeeklyReviewHistory as History } from "@/lib/weekly-review";

function reading(values: ReviewValues) {
  return `${values.startTime ?? "unknown"}–${values.finishTime ?? "unknown"}, break ${values.breakMinutes == null ? "unknown" : `${values.breakMinutes}m`}`;
}

export function WeeklyReviewHistory({ history }: { history?: History }) {
  return history?.length ? <ul className="space-y-1 text-xs">
    {history.map(event => <li key={event.requestId}>
      <time dateTime={event.timestamp}>{event.timestamp}</time>{event.reviewer ? ` · ${event.reviewer}` : ""}:{" "}
      {event.action === "flag"
        ? <>Question about {reviewFields[event.field].toLowerCase()}: {event.question} ({event.source.filename ?? "No source sheet"}{event.source.rowId ? ` · row ${event.source.rowId}` : ""})</>
        : <>{event.reason ? <>Reviewed {reading(event.previousValue)} → {reading(event.newValue)}. {event.answer ? null : event.reason}</> : <>Confirmed {reading(event.newValue)}.</>}
          {event.answer ? <> Answer: {reviewFields[event.answer.field]} = {event.answer.value}. Source: {event.answer.provenance}.</> : null}</>}
    </li>)}
  </ul> : null;
}
