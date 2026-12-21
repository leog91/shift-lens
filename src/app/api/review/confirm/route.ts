import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { applyReviewConfirmation } from "@/lib/review-actions";
import { updateLocalWeek } from "@/lib/local-sqlite-store";
import { parseLocalWeek } from "@/lib/week-data";
import { requireLocalDataMode } from "@/lib/data-mode";

const ConfirmReviewSchema = z.object({
  weekId: z.string().min(1),
  reviewItemId: z.string(),
  confirmedValue: z.string().min(1)
});

export async function POST(request: NextRequest) {
  try {
    requireLocalDataMode();
    const body = ConfirmReviewSchema.parse(await request.json());
    updateLocalWeek(body.weekId, week => applyReviewConfirmation(parseLocalWeek(week), body.reviewItemId, body.confirmedValue));
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unable to confirm review item." }, { status: 400 });
  }
}
