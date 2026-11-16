import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { extractRosterProposals } from "@/lib/extract-roster";

const InputSchema = z.object({ weekId: z.string().min(1), documentId: z.string().min(1) });

export async function POST(request: NextRequest) {
  try {
    return NextResponse.json(await extractRosterProposals(InputSchema.parse(await request.json())));
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unable to extract roster." }, { status: 400 });
  }
}
