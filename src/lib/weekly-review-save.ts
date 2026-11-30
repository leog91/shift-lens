import { createHash } from "node:crypto";
import { z } from "zod";
import type { LocalWeek } from "./week-data";
import { openQuestion, proposedReviewValues, requiresRosterFinishReview, ReviewFieldSchema, reviewClock, reviewDocument, reviewEntries, reviewMinutes, reviewValues, type ReviewEntry, type WeeklyReviewHistory } from "./weekly-review";

const request = { weekId: z.string().min(1), rowId: z.string().min(1), kind: z.enum(["actual", "planned"]), requestId: z.uuid(), version: z.string() };
const note = z.string().trim().min(1).max(500);
export const SaveWeeklyReviewSchema = z.discriminatedUnion("action", [
  z.object({ ...request, action: z.literal("flag"), field: ReviewFieldSchema, question: note }),
  z.object({
    ...request, action: z.literal("confirm"),
    values: z.object({ startTime: z.string(), finishTime: z.string(), breakMinutes: z.number().int().nonnegative() }),
    reason: note.optional()
  })
]);

export function reviewVersion(entry: ReviewEntry, document: ReturnType<typeof reviewDocument>) {
  return createHash("sha256").update(JSON.stringify([entry, document?.id, document?.path])).digest("hex");
}

export function applyWeeklyReview(week: LocalWeek, input: z.infer<typeof SaveWeeklyReviewSchema>): LocalWeek | null {
  const rows = input.kind === "actual" ? week.shifts : week.rosterEstimates;
  const existing = rows?.find(row => row.id === input.rowId);
  const history = existing?.weeklyReviewHistory ?? [];
  // A lost response can be retried even though the entry has left the queue.
  if (history.some(event => event.requestId === input.requestId)) return null;
  const entry = reviewEntries(week).find(candidate => candidate.kind === input.kind && candidate.row.id === input.rowId);
  if (!entry) throw new Error("This entry is no longer awaiting review. Reload to see the current queue.");
  const document = reviewDocument(week, entry);
  if (reviewVersion(entry, document) !== input.version) throw new Error("This entry changed since it was opened. Reload to review the current values.");

  const question = openQuestion(history);
  const metadata = { requestId: input.requestId, timestamp: new Date().toISOString(), reviewer: null };
  let event: WeeklyReviewHistory[number];
  if (input.action === "flag") {
    if (question) throw new Error("This entry already has an open question.");
    event = {
      ...metadata, action: "flag", field: input.field, question: input.question,
      source: {
        documentId: document?.id ?? (entry.kind === "actual" ? entry.row.sourceDocumentId ?? null : null),
        filename: document?.filename ?? entry.row.sourceDocument ?? null,
        rowId: entry.kind === "actual" ? entry.row.sourceRowId ?? null : null
      }
    };
  } else {
    const previousValue = reviewValues(entry.row);
    const proposed = proposedReviewValues(entry);
    const { values, reason } = input;
    const changed = proposed.startTime !== values.startTime || proposed.finishTime !== values.finishTime || proposed.breakMinutes !== values.breakMinutes;
    const closingTime = entry.kind === "planned" && requiresRosterFinishReview(entry.row.rawFinishTime);
    for (const field of ["startTime", "finishTime"] as const) {
      if ((values[field] !== previousValue[field] || question?.field === field || (closingTime && field === "finishTime")) && !reviewClock.test(values[field])) {
        throw new Error("Corrected times must use HH:mm.");
      }
    }
    if (reviewMinutes(values) == null) throw new Error("Enter valid start, finish, and break values before confirming.");
    if ((changed || question || closingTime) && !reason) throw new Error(question ? "Enter where the answer came from." : "Enter a reason for the correction or closing-time verification.");
    event = {
      ...metadata, action: "confirm", previousValue, newValue: values,
      reason: reason ?? (previousValue.breakMinutes !== proposed.breakMinutes ? "Confirmed the proposed zero-minute roster break." : null),
      answer: question && reason ? { questionId: question.requestId, field: question.field, value: values[question.field], provenance: reason } : null
    };
  }

  const weeklyReviewHistory = [...history, event];
  const update = input.action === "confirm" ? { ...input.values, status: "confirmed" as const, weeklyReviewHistory } : { weeklyReviewHistory };
  if (entry.kind === "actual") {
    return { ...week, shifts: week.shifts.map(row => row.id === input.rowId
      ? { ...row, ...update, ...(input.action === "confirm" ? { uncertainFields: [] } : {}) } : row) };
  }
  return { ...week, rosterEstimates: week.rosterEstimates?.map(row => row.id === input.rowId ? { ...row, ...update } : row) };
}
