import { NextRequest, NextResponse } from "next/server";
import { requireLocalDataMode } from "@/lib/data-mode";
import { readLocalSyncState, updateLocalWeek } from "@/lib/local-sqlite-store";
import { localSyncConfig } from "@/lib/sync/config";
import { syncTarget } from "@/lib/sync/worker";
import { parseLocalWeek } from "@/lib/week-data";
import { applyWeeklyReview, SaveWeeklyReviewSchema } from "@/lib/weekly-review-save";

function actualSaveMessage() {
  try {
    const config = localSyncConfig();
    if (!config) return "Confirmed and saved locally. Cloud sync is not configured.";
    const state = readLocalSyncState();
    if (state && state.acknowledged_revision === state.revision && state.acknowledged_target === syncTarget(config)) {
      return "Confirmed and saved locally. Verified data is synced.";
    }
    return "Confirmed and saved locally. Verified data is pending sync.";
  } catch {
    return "Confirmed and saved locally. Sync status is unavailable.";
  }
}

export async function POST(request: NextRequest) {
  try {
    requireLocalDataMode();
    const input = SaveWeeklyReviewSchema.parse(await request.json());
    updateLocalWeek(input.weekId, week => applyWeeklyReview(parseLocalWeek(week), input));
    const message = input.action === "flag" ? "Question saved locally."
      : input.kind === "planned" ? "Planned estimate confirmed and saved locally." : actualSaveMessage();
    return NextResponse.json({ ok: true, message });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unable to save review." }, { status: 400 });
  }
}
