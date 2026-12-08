import { z } from "zod";
import { workedMinutes } from "@/domain/reconciliation/time";
import type { LocalWeek } from "./week-data";

export const reviewFields = {
  startTime: "Start time",
  finishTime: "Finish time",
  breakMinutes: "Break minutes"
};

export const ReviewFieldSchema = z.enum(["startTime", "finishTime", "breakMinutes"]);
export const reviewClock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const ValuesSchema = z.object({
  startTime: z.string().nullable(),
  finishTime: z.string().nullable(),
  breakMinutes: z.number().int().nullable()
});

const event = {
  requestId: z.uuid(),
  timestamp: z.string(),
  reviewer: z.string().nullable()
};

export const WeeklyReviewHistorySchema = z.array(z.discriminatedUnion("action", [
  z.object({
    ...event,
    action: z.literal("flag"),
    field: ReviewFieldSchema,
    question: z.string(),
    source: z.object({ documentId: z.string().nullable(), filename: z.string().nullable(), rowId: z.string().nullable() })
  }),
  z.object({
    ...event,
    action: z.literal("confirm"),
    previousValue: ValuesSchema,
    newValue: ValuesSchema,
    reason: z.string().nullable(),
    answer: z.object({
      questionId: z.uuid(),
      field: ReviewFieldSchema,
      value: z.union([z.string(), z.number().int()]),
      provenance: z.string()
    }).nullable()
  })
]));

export type WeeklyReviewHistory = z.infer<typeof WeeklyReviewHistorySchema>;
export type ReviewField = z.infer<typeof ReviewFieldSchema>;
export type ReviewValues = z.infer<typeof ValuesSchema>;
type Actual = LocalWeek["shifts"][number];
type Planned = NonNullable<LocalWeek["rosterEstimates"]>[number];
export type ReviewEntry = { kind: "actual"; row: Actual } | { kind: "planned"; row: Planned };
export type ReviewFilter = ReviewEntry["kind"] | "questions" | "other";

export function openQuestion(history?: WeeklyReviewHistory) {
  const last = history?.at(-1);
  return last?.action === "flag" ? last : null;
}

export function outstandingActualFields(row: Actual, questionField = openQuestion(row.weeklyReviewHistory)?.field) {
  return ReviewFieldSchema.options.filter(field => row[field] == null || row[field] === "" || row.uncertainFields?.includes(field) || questionField === field);
}

export function reviewEntries(week: Pick<LocalWeek, "shifts" | "rosterEstimates">): ReviewEntry[] {
  return [
    ...week.shifts.filter(row => row.status !== "dismissed" &&
      (row.status === "uncertain" || row.status === "extracted" || outstandingActualFields(row).length)).map(row => ({ kind: "actual" as const, row })),
    ...(week.rosterEstimates ?? []).filter(row => row.status === "extracted").map(row => ({ kind: "planned" as const, row }))
  ];
}

export function reviewFilter(entry: ReviewEntry): ReviewFilter {
  return openQuestion(entry.row.weeklyReviewHistory) ? "questions" : entry.kind;
}

export function reviewCounts(week: LocalWeek) {
  const counts = { actual: 0, planned: 0, questions: 0, other: week.reviewItems.length };
  for (const entry of reviewEntries(week)) counts[reviewFilter(entry)]++;
  return counts;
}

export function reviewValues(row: ReviewValues): ReviewValues {
  return { startTime: row.startTime, finishTime: row.finishTime, breakMinutes: row.breakMinutes };
}

export function proposedReviewValues({ kind, row }: ReviewEntry): ReviewValues {
  const values = reviewValues(row);
  // The roster editor offers zero for unprinted breaks. A reviewer still has
  // to accept that proposal; the stored reading remains null until then.
  return kind === "planned" && values.breakMinutes == null ? { ...values, breakMinutes: 0 } : values;
}

export function requiresRosterFinishReview(rawFinishTime: string | null) {
  return /\bcl(?:ose)?\b/i.test(rawFinishTime ?? "");
}

export function reviewMinutes(values: ReviewValues) {
  if (!values.startTime || !values.finishTime || values.breakMinutes == null || !Number.isInteger(values.breakMinutes)) return null;
  return workedMinutes(values.startTime, values.finishTime, values.breakMinutes);
}

export function reviewDocument(week: LocalWeek, entry: ReviewEntry) {
  const { row } = entry;
  if (entry.kind === "actual" && entry.row.sourceDocumentId) {
    return week.documents.find(doc => doc.id === entry.row.sourceDocumentId && doc.documentType === "daily_sheet");
  }
  const candidates = week.documents.filter(doc =>
    doc.documentType === (entry.kind === "actual" ? "daily_sheet" : "roster") && doc.filename === row.sourceDocument);
  if (candidates.length === 1) return candidates[0];
  const dated = candidates.filter(doc => doc.documentDate === row.date);
  return dated.length === 1 ? dated[0] : undefined;
}
