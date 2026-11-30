import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { workedMinutes } from "@/domain/reconciliation";
import { requireLocalDataMode } from "@/lib/data-mode";
import { writeWeekById } from "@/lib/local-week-store";
import { getWeekData } from "@/lib/week-data";
import { openQuestion } from "@/lib/weekly-review";

const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const ConfirmRosterEstimateSchema = z.object({
  weekId: z.string().min(1), estimateId: z.string().min(1), breakMinutes: z.number().int().nonnegative(),
  startTime: clock.optional(), finishTime: clock.optional()
});

export async function POST(request: NextRequest) {
  try {
    requireLocalDataMode();
    const input = ConfirmRosterEstimateSchema.parse(await request.json());
    const week = getWeekData(input.weekId);
    if (week.id !== input.weekId) throw new Error("Week was not found.");
    const estimate = (week.rosterEstimates ?? []).find((item) => item.id === input.estimateId);
    if (!estimate) throw new Error("Roster estimate was not found.");
    if (openQuestion(estimate.weeklyReviewHistory)) throw new Error("Answer the open question in the weekly review queue before confirming.");
    if (estimate.status === "confirmed") return NextResponse.json({ ok: true });
    const startTime = input.startTime ?? estimate.startTime;
    const finishTime = input.finishTime ?? estimate.finishTime;
    if (workedMinutes(startTime, finishTime, input.breakMinutes) == null) throw new Error("Break must be shorter than the shift duration.");
    const audit = `Reviewed ${new Date().toISOString()}: proposed ${estimate.startTime}–${estimate.finishTime}, break ${estimate.breakMinutes ?? "unknown"}; accepted ${startTime}–${finishTime}, break ${input.breakMinutes}.`;
    writeWeekById(week.id, { ...week, rosterEstimates: (week.rosterEstimates ?? []).map((item) => item.id === input.estimateId ? {
      ...item, startTime, finishTime, breakMinutes: input.breakMinutes, status: "confirmed",
      reviewReason: [item.reviewReason, audit].filter(Boolean).join(" ")
    } : item) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unable to confirm roster estimate." }, { status: 400 });
  }
}
