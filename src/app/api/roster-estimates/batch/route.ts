import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRosterBatch, pauseRosterBatch, startRosterBatch, stepRosterBatch } from "@/lib/roster-batch";

export const runtime = "nodejs";

export async function GET() {
  try { return NextResponse.json({ ok: true, job: getRosterBatch() }); }
  catch (error) { return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unavailable" }, { status: 400 }); }
}

export async function POST(request: NextRequest) {
  try {
    const { action } = z.object({ action: z.enum(["start", "resume", "pause", "step", "retry"]) }).parse(await request.json());
    const job = action === "step" ? await stepRosterBatch() : action === "pause" ? pauseRosterBatch() : await startRosterBatch(action === "retry");
    return NextResponse.json({ ok: true, job });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Batch failed" }, { status: 400 });
  }
}
