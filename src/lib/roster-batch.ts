import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireLocalDataMode } from "./data-mode";
import { getLocalWorkflowValue, setLocalWorkflowValue } from "./local-sqlite-store";
import { getLocalWeeks } from "./local-sqlite-store";
import { getRosterCheckpoint } from "./roster-extraction-state";
import { createProfileBackup } from "./profile-backups";
import { extractRosterProposals } from "./extract-roster";
import { legacyOcrConfiguration, OcrConfigurationSchema } from "@/extraction/ocr-config";
import { getExtractionConfiguration } from "./extraction-settings";

const ItemSchema = z.object({
  documentId: z.string(), weekId: z.string(), weekStarting: z.string(), filename: z.string(),
  status: z.enum(["pending", "running", "done", "skipped", "failed"]),
  proposals: z.number().default(0), assignments: z.number().default(0),
  warnings: z.array(z.string()).default([]), error: z.string().nullable().default(null),
  lease: z.object({ id: z.string(), pid: z.number(), startedAt: z.string() }).nullable().default(null)
});
const JobSchema = z.object({
  id: z.string(), status: z.enum(["ready", "running", "paused", "complete"]),
  createdAt: z.string(), updatedAt: z.string(), backupId: z.string(),
  configuration: OcrConfigurationSchema.default(legacyOcrConfiguration),
  items: z.array(ItemSchema)
});
export type RosterBatchJob = z.infer<typeof JobSchema>;
export type RosterBatchItem = z.infer<typeof ItemSchema>;

const runtime = globalThis as typeof globalThis & { shiftLensRosterLeases?: Set<string> };
const activeLeases = runtime.shiftLensRosterLeases ??= new Set<string>();
const key = "roster:batch";
function save(job: RosterBatchJob) {
  job.updatedAt = new Date().toISOString();
  setLocalWorkflowValue(key, job);
  return job;
}

function leaseAlive(lease: NonNullable<RosterBatchItem["lease"]>) {
  if (Date.now() - Date.parse(lease.startedAt) > 20 * 60_000) return false;
  if (lease.pid === process.pid) return activeLeases.has(lease.id);
  try { process.kill(lease.pid, 0); return true; } catch { return false; }
}

export function getRosterBatch(): RosterBatchJob | null {
  requireLocalDataMode();
  const parsed = JobSchema.safeParse(getLocalWorkflowValue(key));
  if (!parsed.success) return null;
  const job = parsed.data;
  let recovered = false;
  for (const item of job.items) {
    if (item.status === "running" && (!item.lease || !leaseAlive(item.lease))) {
      item.status = "pending";
      item.lease = null;
      recovered = true;
    }
  }
  if (recovered) { job.status = "paused"; save(job); }
  return job;
}

export function batchCounts(job: RosterBatchJob) {
  return {
    total: job.items.length,
    finished: job.items.filter(i => ["done", "skipped", "failed"].includes(i.status)).length,
    done: job.items.filter(i => i.status === "done").length,
    skipped: job.items.filter(i => i.status === "skipped").length,
    failed: job.items.filter(i => i.status === "failed").length
  };
}

export async function startRosterBatch(retryFailed = false) {
  requireLocalDataMode();
  const current = getRosterBatch();
  if (current && current.status !== "complete") {
    current.status = current.items.some(item => item.status === "running") ? "running" : "ready";
    if (retryFailed) for (const item of current.items) if (item.status === "failed") { item.status = "pending"; item.error = null; }
    return save(current);
  }
  const configuration = getExtractionConfiguration();
  const backup = await createProfileBackup();
  // A second browser might have started a batch while the backup was running.
  const concurrent = getRosterBatch();
  if (concurrent && concurrent.status !== "complete") return concurrent;
  const prior = new Map(current?.items.map(item => [item.documentId, item]) ?? []);
  const items: RosterBatchItem[] = getLocalWeeks().flatMap(week => week.documents.filter(d => d.documentType === "roster").map(document => {
    const previous = prior.get(document.id);
    if (previous?.status === "done" || previous?.status === "skipped") return previous;
    const checkpoint = getRosterCheckpoint(document.id);
    const existing = (week.rosterEstimates ?? []).filter(row => row.sourceDocument === document.filename);
    const assignments = (week.rosterAssignments ?? []).filter(row => row.sourceDocument === document.filename);
    return {
      documentId: document.id, weekId: week.id, weekStarting: week.weekStarting, filename: document.filename,
      status: checkpoint || existing.length || assignments.length ? "skipped" as const : previous?.status === "failed" && !retryFailed ? "failed" as const : "pending" as const,
      proposals: existing.length, assignments: assignments.length, warnings: checkpoint?.extraction.qualityWarnings ?? [],
      error: previous?.status === "failed" && !retryFailed ? previous.error : null, lease: null
    };
  }));
  return save({
    id: randomUUID(), status: items.some(item => item.status === "pending") ? "ready" : "complete",
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), backupId: backup.id, configuration, items
  });
}

export function pauseRosterBatch() {
  const job = getRosterBatch();
  if (!job) throw new Error("No batch exists.");
  job.status = "paused";
  return save(job);
}

/** One HTTP step processes one image. No long-lived background task is needed:
 * browser/CLI clients can close, reopen and resume from the durable checkpoint. */
export async function stepRosterBatch() {
  const job = getRosterBatch();
  if (!job) throw new Error("Start the batch first.");
  if (job.status === "paused" || job.status === "complete" || job.items.some(item => item.status === "running")) return job;
  const item = job.items.find(item => item.status === "pending");
  if (!item) { job.status = "complete"; return save(job); }
  const lease = { id: randomUUID(), pid: process.pid, startedAt: new Date().toISOString() };
  activeLeases.add(lease.id);
  item.status = "running"; item.lease = lease; job.status = "running";
  save(job);
  try {
    const result = await extractRosterProposals({ weekId: item.weekId, documentId: item.documentId }, job.configuration);
    item.status = "done"; item.proposals = result.createdEstimates; item.assignments = result.createdAssignments;
    item.warnings = result.qualityWarnings; item.error = null;
  } catch (error) {
    item.status = "failed"; item.error = error instanceof Error ? error.message : "Extraction failed.";
  }
  try {
    const latest = getRosterBatch();
    if (!latest || latest.id !== job.id) throw new Error("Batch changed during extraction.");
    latest.items = latest.items.map(row => row.documentId === item.documentId ? { ...item, lease: null } : row);
    if (latest.status !== "paused") latest.status = latest.items.some(row => row.status === "pending") ? "ready" : "complete";
    return save(latest);
  } finally {
    activeLeases.delete(lease.id);
  }
}
