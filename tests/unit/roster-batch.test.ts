import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalWeek } from "@/lib/week-data";

const mocks = vi.hoisted(() => ({ values: new Map<string, unknown>(), weeks: vi.fn(), extract: vi.fn(), backup: vi.fn(), settings: vi.fn() }));
vi.mock("@/lib/data-mode", () => ({ requireLocalDataMode: () => {} }));
vi.mock("@/lib/local-sqlite-store", () => ({
  getLocalWorkflowValue: (key: string) => structuredClone(mocks.values.get(key) ?? null),
  setLocalWorkflowValue: (key: string, value: unknown) => mocks.values.set(key, structuredClone(value)),
  getExtractionSettingsValue: mocks.settings,
  getLocalWeeks: mocks.weeks
}));
vi.mock("@/lib/roster-extraction-state", () => ({ getRosterCheckpoint: () => null }));
vi.mock("@/lib/profile-backups", () => ({ createProfileBackup: mocks.backup }));
vi.mock("@/lib/extract-roster", () => ({ extractRosterProposals: mocks.extract }));
import { getRosterBatch, pauseRosterBatch, startRosterBatch, stepRosterBatch } from "@/lib/roster-batch";

function weeks(): LocalWeek[] {
  return [{ id: "fictional-week", weekStarting: "2026-11-09", status: "open", photoAssignments: [], employees: [], shifts: [], payroll: [], reviewItems: [], documents: ["a", "b"].map(id => ({ id, documentType: "roster", documentDate: "2026-11-09", filename: `${id}.jpg`, path: `photo-inbox/${id}.jpg`, qualityWarnings: [] })) }];
}
beforeEach(() => {
  mocks.values.clear(); vi.clearAllMocks();
  mocks.settings.mockReturnValue(null);
  mocks.weeks.mockReturnValue(weeks()); mocks.backup.mockResolvedValue({ id: "fictional-backup" });
  mocks.extract.mockResolvedValue({ ok: true, createdEstimates: 3, createdAssignments: 1, qualityWarnings: [] });
});

describe("durable roster batches", () => {
  it("creates a backup and resumes the same queue without restarting completed work", async () => {
    const first = await startRosterBatch();
    expect(mocks.backup).toHaveBeenCalledOnce();
    expect(first.items.map(i => i.status)).toEqual(["pending", "pending"]);
    await stepRosterBatch();
    expect((await startRosterBatch()).id).toBe(first.id);
    expect(mocks.backup).toHaveBeenCalledOnce();
    expect(getRosterBatch()?.items.map(i => i.status)).toEqual(["done", "pending"]);
  });
  it("skips source images that already have proposals, preserving assisted and reviewed data", async () => {
    const w = weeks();
    w[0].rosterEstimates = [{ id: "roster-vision-fictional", employeeId: "example", employeeName: "Example", date: "2026-11-09", startTime: "09:00", finishTime: "16:00", breakMinutes: null, sourceDocument: "a.jpg", status: "extracted", rawFinishTime: "4", reviewReason: "Needs review" }];
    mocks.weeks.mockReturnValue(w);
    expect((await startRosterBatch()).items.map(i => i.status)).toEqual(["skipped", "pending"]);
  });
  it("leases one image at a time and pauses safely during an in-flight request", async () => {
    let finish!: (value: unknown) => void;
    mocks.extract.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await startRosterBatch();
    const inFlight = stepRosterBatch();
    await Promise.resolve();
    expect((await stepRosterBatch()).status).toBe("running");
    expect(mocks.extract).toHaveBeenCalledOnce();
    pauseRosterBatch();
    finish({ createdEstimates: 2, createdAssignments: 0, qualityWarnings: [] });
    expect((await inFlight).status).toBe("paused");
    expect(getRosterBatch()?.items.map(i => i.status)).toEqual(["done", "pending"]);
  });
  it("recovers an interrupted local-process lease as pending, not falsely completed", async () => {
    const job = await startRosterBatch();
    job.status = "running";
    job.items[0].status = "running";
    job.items[0].lease = { id: "no-live-request", pid: process.pid, startedAt: new Date().toISOString() };
    mocks.values.set("roster:batch", job);
    expect(getRosterBatch()).toMatchObject({ status: "paused" });
    expect(getRosterBatch()?.items[0].status).toBe("pending");
  });
  it("persists per-image failures and retries failed items without duplicating completed ones", async () => {
    mocks.extract.mockRejectedValueOnce(new Error("Fictional OCR outage"));
    await startRosterBatch();
    await stepRosterBatch();
    const finished = await stepRosterBatch();
    expect(finished.status).toBe("complete");
    expect(finished.items.map(i => i.status)).toEqual(["failed", "done"]);
    const retried = await startRosterBatch(true);
    expect(retried.items.map(i => i.status)).toEqual(["pending", "done"]);
  });
  it("uses the configuration captured when the queue started", async () => {
    mocks.settings.mockReturnValue({ model: "pp-ocrv6-medium", device: "cpu" });
    await startRosterBatch();
    mocks.settings.mockReturnValue({ model: "pp-ocrv5-english", device: "auto" });
    await stepRosterBatch();
    expect(mocks.extract).toHaveBeenCalledWith(
      { weekId: "fictional-week", documentId: "a" },
      { model: "pp-ocrv6-medium", device: "cpu", preprocessing: "document-default" }
    );
  });
});
