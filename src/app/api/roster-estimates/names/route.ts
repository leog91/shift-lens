import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireLocalDataMode } from "@/lib/data-mode";
import { getWeekData } from "@/lib/week-data";
import { getRosterCheckpoint, unmatchedRosterNames } from "@/lib/roster-extraction-state";
import { resolveLocalRosterName } from "@/lib/local-sqlite-store";

const Input = z.object({
  weekId: z.string().min(1), documentId: z.string().min(1), rawName: z.string().trim().min(1).max(80),
  employeeId: z.string().min(1).optional(), displayName: z.string().trim().min(1).max(80).optional()
}).refine(value => Boolean(value.employeeId) !== Boolean(value.displayName), "Select an existing employee or enter a new name, not both.");

export async function POST(request: NextRequest) {
  try {
    requireLocalDataMode();
    const input = Input.parse(await request.json());
    const week = getWeekData(input.weekId);
    const document = week.documents.find(d => d.id === input.documentId && d.documentType === "roster");
    if (week.id !== input.weekId || !document) throw new Error("Roster was not found.");
    if (!unmatchedRosterNames(document.qualityWarnings, getRosterCheckpoint(document.id)).includes(input.rawName)) throw new Error("That unmatched label was not found on this roster.");
    const employee = resolveLocalRosterName(input);
    return NextResponse.json({ ok: true, employee });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unable to link employee" }, { status: 400 });
  }
}
