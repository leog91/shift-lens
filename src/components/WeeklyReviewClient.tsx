"use client";

import { useRef, useState } from "react";
import type { z } from "zod";
import { formatDuration } from "@/domain/reconciliation/time";
import { openQuestion, outstandingActualFields, proposedReviewValues, requiresRosterFinishReview, reviewClock, reviewFields, reviewFilter, reviewMinutes, type ReviewFilter, type ReviewEntry, type ReviewField } from "@/lib/weekly-review";
import type { SaveWeeklyReviewSchema } from "@/lib/weekly-review-save";
import type { LocalWeek } from "@/lib/week-data";
import { ReviewQueueClient } from "./ReviewQueueClient";
import { ReviewSourceImage } from "./ReviewSourceImage";

type Entry = ReviewEntry & { version: string; document?: LocalWeek["documents"][number] };
type Save = z.input<typeof SaveWeeklyReviewSchema>;
type Action = Pick<Extract<Save, { action: "flag" }>, "action" | "field" | "question">
  | Pick<Extract<Save, { action: "confirm" }>, "action" | "values" | "reason">;

const tabs = {
  actual: "Actual shifts",
  planned: "Planned roster entries",
  questions: "Open questions",
  other: "Other review items"
};
const fields = Object.entries(reviewFields) as [ReviewField, string][];
const primary = "rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-50";
const secondary = "rounded border px-3 py-2 disabled:opacity-50";

export function WeeklyReviewClient({ weekId, entries, reviewItems, filter, initialEntry, readOnly }: {
  weekId: string; entries: Entry[]; reviewItems: LocalWeek["reviewItems"]; filter: ReviewFilter; initialEntry?: string; readOnly: boolean;
}) {
  const [saved, setSaved] = useState<Record<string, Action>>({});
  const [selected, setSelected] = useState(initialEntry ?? "");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const counts = { actual: 0, planned: 0, questions: 0, other: reviewItems.length };
  const queue = entries.filter(entry => {
    const action = saved[entry.version]?.action;
    if (action !== "confirm") counts[action === "flag" ? "questions" : reviewFilter(entry)]++;
    return !action && reviewFilter(entry) === filter;
  });
  const active = queue.find(entry => entry.version === selected) ?? queue[0];

  return <div className="space-y-4">
    <nav className="flex flex-wrap gap-2" aria-label="Review queue filters">
      {(Object.keys(tabs) as ReviewFilter[]).filter(tab => tab !== "other" || counts.other).map(tab =>
        <a className={`rounded border px-3 py-2 text-sm ${filter === tab ? "bg-blue-50 font-bold" : "bg-white"}`}
          key={tab} aria-current={filter === tab ? "page" : undefined} href={`?queue=${tab}`}>{tabs[tab]} ({counts[tab]})</a>)}
    </nav>
    {readOnly ? <p className="demo-notice">Demo account: review entries are read-only.</p> : null}
    <OutstandingActualFields entries={entries} saved={saved} onSelect={(version, tab) => { if (tab === filter) setSelected(version); }} />
    <p className="text-sm font-medium text-green-800" role="status">{message}</p>
    {filter === "other" ? <ReviewQueueClient weekId={weekId} reviewItems={reviewItems} readOnly={readOnly} />
      : active ? <>
        <label className="flex flex-wrap items-center gap-2 text-sm">{filter === "questions" ? "Question to revisit" : "Entry to review"}
          <select className="rounded border bg-white p-2" disabled={busy} value={active.version} onChange={event => setSelected(event.target.value)}>
            {queue.map(entry => <option key={entry.version} value={entry.version}>
              {entry.row.date} · {entry.row.employeeName} · {filter === "questions"
                ? `${entry.kind} ${reviewFields[openQuestion(entry.row.weeklyReviewHistory)!.field].toLowerCase()}`
                : `${entry.row.startTime ?? "?"}–${entry.row.finishTime ?? "?"}`}
            </option>)}
          </select>
        </label>
        <article id="review-entry" tabIndex={-1} className="grid min-w-0 scroll-mt-4 items-start gap-4 rounded-lg border bg-white p-4 md:grid-cols-2">
          <ReviewCard key={active.version} weekId={weekId} entry={active} readOnly={readOnly} onBusy={setBusy}
            onSaved={(action, result) => {
              setSaved(current => ({ ...current, [active.version]: action }));
              setSelected(queue[queue.indexOf(active) + 1]?.version ?? "");
              setMessage(result);
            }} />
          <div className="min-w-0 space-y-2">
            {active.document ? <ReviewSourceImage key={active.document.path} path={active.document.path} employeeName={active.row.employeeName}
              extraction={active.kind === "actual" ? active.row.extraction : undefined} zoomable />
              : <p className="rounded border bg-stone-50 p-4">Source image unavailable.</p>}
            {active.kind === "actual" && active.document && !readOnly ? <a className="text-sm underline"
              href={`/weeks/${weekId}/actual?date=${encodeURIComponent(active.document.documentDate ?? active.row.date)}`}>Open daily sheet and rescan options</a> : null}
          </div>
        </article>
      </> : <p className="rounded border bg-white p-4 text-green-800">
        {filter === "questions" ? "No open questions."
          : counts.actual || counts.planned || counts.questions || counts.other ? `No ${filter === "actual" ? "actual shifts" : "planned roster entries"} ready to review.` : "Review queue is clear."}
      </p>}
  </div>;
}

function OutstandingActualFields({ entries, saved, onSelect }: {
  entries: Entry[]; saved: Record<string, Action>; onSelect: (version: string, queue: ReviewFilter) => void;
}) {
  const byDay = new Map<string, { id: string; version: string; employee: string; labels: string[]; queue: ReviewFilter }[]>();
  for (const entry of entries) {
    const action = saved[entry.version];
    if (entry.kind !== "actual" || action?.action === "confirm") continue;
    const { row } = entry;
    const questionField = action?.action === "flag" ? action.field : openQuestion(row.weeklyReviewHistory)?.field;
    const labels = outstandingActualFields(row, questionField).map(field => reviewFields[field]);
    if (!labels.length) continue;
    const day = byDay.get(row.date) ?? [];
    day.push({ id: row.id, version: entry.version, employee: row.employeeName, labels, queue: questionField ? "questions" : "actual" });
    byDay.set(row.date, day);
  }
  return <section className="space-y-2 rounded-lg border bg-white p-4" aria-labelledby="needs-checking">
    <h2 id="needs-checking" className="text-lg font-semibold">What still needs checking?</h2>
    {byDay.size === 0 ? <p className="text-sm text-stone-600">No actual shifts have missing or uncertain start times, finish times, or breaks.</p>
      : <div className="max-h-72 space-y-3 overflow-y-auto text-sm">
        {[...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => <div key={date}>
          <h3 className="font-semibold"><time dateTime={date}>{date}</time></h3>
          <ul className="list-inside list-disc">
            {rows.map(row => <li key={row.id}><a className="font-medium text-blue-800 underline" href={`?${new URLSearchParams({ queue: row.queue, row: row.id })}#review-entry`}
              onClick={() => onSelect(row.version, row.queue)}>
              {row.employee}
            </a> — {row.labels.join(", ")}</li>)}
          </ul>
        </div>)}
      </div>}
  </section>;
}

function ReviewCard({ weekId, entry, readOnly, onBusy, onSaved }: {
  weekId: string; entry: Entry; readOnly: boolean; onBusy: (busy: boolean) => void; onSaved: (action: Action, message: string) => void;
}) {
  const { row, kind, document } = entry;
  const question = openQuestion(row.weeklyReviewHistory);
  const proposed = proposedReviewValues(entry);
  const proposedRosterBreak = kind === "planned" && row.breakMinutes == null;
  const closingTime = entry.kind === "planned" && requiresRosterFinishReview(entry.row.rawFinishTime);
  const needsValues = reviewMinutes(proposed) == null || closingTime;
  const [mode, setMode] = useState<"review" | "correct" | "flag">(question || needsValues ? "correct" : "review");
  const [start, setStart] = useState(question?.field === "startTime" ? "" : proposed.startTime ?? "");
  const [finish, setFinish] = useState(question?.field === "finishTime" || closingTime ? "" : proposed.finishTime ?? "");
  const [breakValue, setBreakValue] = useState(question?.field === "breakMinutes" ? "" : String(proposed.breakMinutes ?? ""));
  const [reason, setReason] = useState("");
  const [field, setField] = useState<ReviewField>(fields.find(([key]) => proposed[key] == null)?.[0] ?? (closingTime ? "finishTime" : "startTime"));
  const [prompt, setPrompt] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const values = mode === "correct" ? {
    startTime: start.trim(), finishTime: finish.trim(), breakMinutes: /^\d+$/.test(breakValue.trim()) ? Number(breakValue) : null
  } : proposed;
  const invalidClock = mode === "correct" && (["startTime", "finishTime"] as const).some(key => {
    const value = values[key];
    return value && (value !== proposed[key] || key === question?.field || (key === "finishTime" && closingTime)) && !reviewClock.test(value);
  });
  const net = invalidClock ? null : reviewMinutes(values);

  async function save(action: Action) {
    if (lock.current || readOnly) return;
    lock.current = true;
    setSaving(true);
    onBusy(true);
    setError("");
    try {
      const key = JSON.stringify(action);
      if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
      const response = await fetch("/api/review/entry", {
        method: "POST",
        signal: AbortSignal.timeout(20_000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...action, weekId, kind, rowId: row.id, version: entry.version, requestId: attempt.current.id })
      });
      const result = await response.json() as { ok: boolean; message?: string; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Unable to save review.");
      onSaved(action, result.message ?? "Saved locally.");
    } catch (failure) {
      setError(failure instanceof TypeError || (failure instanceof DOMException && failure.name === "TimeoutError")
        ? "No save response received." : failure instanceof Error ? failure.message : "Unable to save review.");
    } finally {
      lock.current = false;
      setSaving(false);
      onBusy(false);
    }
  }

  function confirm() {
    if (net == null || !values.startTime || !values.finishTime || values.breakMinutes == null) return;
    void save({ action: "confirm", values: { ...values, startTime: values.startTime, finishTime: values.finishTime, breakMinutes: values.breakMinutes },
      reason: mode === "correct" ? reason.trim() : undefined });
  }

  return (
    <div className="min-w-0 space-y-2">
      <h2 className="text-xl font-bold">{row.employeeName}</h2>
      <p><time dateTime={row.date}>{row.date}</time> · <strong>{kind === "actual" ? "Actual worked time" : "Planned roster estimate"}</strong></p>
      {kind === "planned" ? <p className="text-sm text-stone-600">Review this roster segment. Time between split-shift segments is excluded from planned hours.</p> : null}
      <p className="break-words text-sm">Source: {document?.filename ?? row.sourceDocument ?? "No source attached"}
        {entry.kind === "actual" && entry.row.sourceRowId ? ` · row ${entry.row.sourceRowId}` : ""}</p>
      <dl className="grid grid-cols-3 gap-2 rounded bg-stone-50 p-3 text-sm">
        <div><dt>Proposed start</dt><dd className="font-semibold">{proposed.startTime ?? "Unknown"}</dd></div>
        <div><dt>Proposed finish</dt><dd className="font-semibold">{proposed.finishTime ?? "Unknown"}</dd></div>
        <div><dt>Proposed break</dt><dd className="font-semibold">{proposed.breakMinutes == null ? "Unknown" : `${proposed.breakMinutes}m`}</dd>{proposedRosterBreak ? <dd className="text-stone-600">Not printed on roster</dd> : null}</div>
      </dl>
      {entry.kind === "actual" && entry.row.uncertainFields?.length ? <p className="text-sm text-amber-900">Needs checking: {entry.row.uncertainFields.map(key => reviewFields[key as ReviewField] ?? key).join(", ")}.</p> : null}
      {entry.kind === "planned" && entry.row.reviewReason ? <p className="text-sm text-amber-900">{entry.row.reviewReason}</p> : null}
      {closingTime ? <p className="text-sm text-amber-900">The roster says close. Enter a verified finish time.</p> : null}
      {question ? <div className="rounded border border-amber-200 bg-amber-50 p-2 text-sm">
        <strong>Question about {reviewFields[question.field].toLowerCase()}</strong>
        <p>{question.question}</p>
        <p>{question.source.filename ?? "No source sheet"}{question.source.rowId ? ` · row ${question.source.rowId}` : ""}</p>
      </div> : null}
      <fieldset disabled={saving || readOnly} className="space-y-3">
        {mode === "correct" && !readOnly ? <>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-sm">Start time<input className="w-full rounded border p-2" placeholder="HH:mm" value={start} onChange={event => setStart(event.target.value)} /></label>
            <label className="text-sm">Finish time<input className="w-full rounded border p-2" placeholder="HH:mm" value={finish} onChange={event => setFinish(event.target.value)} /></label>
            <label className="text-sm">Break minutes<input className="w-full rounded border p-2" inputMode="numeric" value={breakValue} onChange={event => setBreakValue(event.target.value)} /></label>
          </div>
          <label className="block text-sm">{question ? "Answer provenance (who or what supplied it)" : "Correction reason"}
            <input className="block w-full rounded border p-2" maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
          </label>
        </> : null}
        <p className="text-sm"><strong>{mode === "correct" && !readOnly ? "Net hours preview" : "Proposed net hours"}:</strong> <output>{invalidClock ? "Enter times as HH:mm" : net == null ? "Needs values" : formatDuration(net)}</output></p>
        {mode === "flag" ? <div className="space-y-2 rounded border p-3">
          <label className="block text-sm">Field to clarify <select className="rounded border p-2" value={field} onChange={event => setField(event.target.value as ReviewField)}>
            {fields.map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select></label>
          <label className="block text-sm">Question<textarea className="block w-full rounded border p-2" maxLength={500} rows={2} value={prompt} onChange={event => setPrompt(event.target.value)} /></label>
          <button className={primary} type="button" disabled={!prompt.trim()} onClick={event => { if (event.detail < 2) void save({ action: "flag", field, question: prompt.trim() }); }}>Save question and next</button>
        </div> : null}
        {!readOnly ? <div className="flex flex-wrap gap-2">
          {mode === "review" ? <>
            <button type="button" className={primary} onClick={event => { if (event.detail < 2) confirm(); }}>Confirm and next</button>
            <button type="button" className={secondary} onClick={() => setMode("correct")}>Correct values</button>
          </> : mode === "correct" ? <button type="button" className={primary} disabled={net == null || !reason.trim()} onClick={event => { if (event.detail < 2) confirm(); }}>{question ? "Confirm answer and next" : "Correct and confirm"}</button> : null}
          {!question && mode !== "flag" ? <button type="button" className={secondary} onClick={() => setMode("flag")}>Flag a field</button> : null}
          {!question && mode !== "review" ? <button type="button" className={secondary} onClick={() => setMode(mode === "flag" && needsValues ? "correct" : "review")} disabled={mode === "correct" && needsValues}>Back to proposed values</button> : null}
        </div> : null}
      </fieldset>
      {saving ? <p role="status" className="text-sm">Saving locally…</p> : null}
      {error ? <div role="alert" className="text-sm text-red-700"><p>{error}</p><p>Your edits are still here. Use the same save button to retry.</p></div> : null}
    </div>
  );
}
