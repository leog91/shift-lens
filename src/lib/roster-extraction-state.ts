import { z } from "zod";
import { RosterExtractionSchema, type RosterExtraction } from "@/extraction/schemas";
import { requireLocalDataMode } from "./data-mode";
import { getLocalWorkflowValue, setLocalWorkflowValue } from "./local-sqlite-store";

const CheckpointSchema = z.object({
  version: z.literal(1), documentId: z.string(), weekId: z.string(), filename: z.string(),
  updatedAt: z.string(), createdEstimates: z.number(), createdAssignments: z.number(),
  extraction: RosterExtractionSchema
});
export type RosterCheckpoint = z.infer<typeof CheckpointSchema>;

export function getRosterCheckpoint(documentId: string): RosterCheckpoint | null {
  requireLocalDataMode();
  const parsed = CheckpointSchema.safeParse(getLocalWorkflowValue(`roster:document:${documentId}`));
  return parsed.success ? parsed.data : null;
}

export function saveRosterCheckpoint(input: { documentId: string; weekId: string; filename: string; createdEstimates: number; createdAssignments: number; extraction: RosterExtraction }) {
  requireLocalDataMode();
  const value = { version: 1 as const, ...input, updatedAt: new Date().toISOString() };
  setLocalWorkflowValue(`roster:document:${input.documentId}`, value);
}

export function unmatchedRosterNames(warnings: string[], checkpoint: RosterCheckpoint | null) {
  const names = new Set(checkpoint?.extraction.rows.filter(row => !row.matchedEmployeeId).map(row => row.rawEmployeeName).filter((name): name is string => Boolean(name)) ?? []);
  for (const warning of warnings) {
    const match = /unmatched printed employee ['"](.+?)['"]\. Resolve/.exec(warning);
    if (match) names.add(match[1]);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}
