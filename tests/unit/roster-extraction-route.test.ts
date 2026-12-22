import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { LocalWeek } from "../../src/lib/week-data";

const mocks = vi.hoisted(() => ({ getWeek: vi.fn(), writeWeek: vi.fn(), extract: vi.fn(), getBusinessWorkflowValue: vi.fn() }));
vi.mock("@/lib/week-data", () => ({ getWeekData: mocks.getWeek }));
vi.mock("@/lib/local-week-store", () => ({ writeWeekById: mocks.writeWeek }));
vi.mock("@/lib/data-mode", () => ({ requireLocalDataMode: () => {} }));
vi.mock("@/lib/local-profile", () => ({ localProfilePath: () => "/fictional/roster.jpg" }));
vi.mock("@/lib/roster-extraction-state", () => ({ saveRosterCheckpoint: vi.fn() }));
vi.mock("@/lib/local-sqlite-store", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/local-sqlite-store")>(),
  getExtractionSettingsValue: () => null,
  getBusinessWorkflowValue: mocks.getBusinessWorkflowValue
}));
vi.mock("node:fs", async importOriginal => ({ ...await importOriginal<typeof import("node:fs")>(), existsSync: () => true }));
vi.mock("@/extraction/providers/paddle-ocr", () => ({
  PaddleOcrExtractor: class { extractRoster(input: unknown) { return mocks.extract(input); } }
}));

import { POST as extract } from "../../src/app/api/roster-estimates/extract/route";
import { POST as confirm } from "../../src/app/api/roster-estimates/confirm/route";

const document = { id: "roster", documentType: "roster" as const, filename: "fictional.jpg", documentDate: "2026-04-06", path: "photo-inbox/fictional.jpg", qualityWarnings: [] };
const proposal = { id: "proposal", employeeId: "example", employeeName: "Example", date: "2026-04-06", startTime: "09:00", finishTime: "16:00", breakMinutes: null, sourceDocument: document.filename, status: "extracted" as const, rawFinishTime: "4", reviewReason: "Raw cell: 9 - 4" };
function week(): LocalWeek {
  return { id: "week", weekStarting: "2026-04-06", status: "open", documents: [document], photoAssignments: [], employees: [{ id: "example", displayName: "Example", aliases: [] }], shifts: [], payroll: [], reviewItems: [], rosterEstimates: [proposal], rosterAssignments: [] };
}
function request(body: object) {
  return new NextRequest("http://localhost/api/roster-estimates", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
const extracted = { rowIndex: 0, date: proposal.date, matchedEmployeeId: "example", rawEmployeeName: "Example", rawRosterCell: "9 - 4", start: { normalisedValue: "09:00", rawValue: "9" }, finish: { normalisedValue: "16:00", rawValue: "4" }, reviewReasons: ["Needs review"] };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getBusinessWorkflowValue.mockReturnValue(null);
  mocks.getWeek.mockReturnValue(week());
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ocrEngineAvailable: true })));
});

describe("safe weekly roster extraction", () => {
  it("keeps existing proposals untouched when OCR returns no rows", async () => {
    mocks.extract.mockResolvedValue({ rows: [], qualityWarnings: [] });
    expect((await extract(request({ weekId: "week", documentId: "roster" }))).status).toBe(200);
    expect(mocks.writeWeek).not.toHaveBeenCalled();
    expect(mocks.extract).toHaveBeenCalledWith(expect.objectContaining({
      rosterContext: { weekStarting: "2026-04-06", closeTimes: expect.objectContaining({ monday: "22:00", friday: "23:00" }) }
    }));
  });
  it("preserves raw cells and unknown breaks without confirming anything", async () => {
    mocks.getBusinessWorkflowValue.mockReturnValue({ paidHoursFormat: "total-only", rosterCloseTimes: { monday: "19:30" } });
    mocks.extract.mockResolvedValue({ rows: [extracted], qualityWarnings: [] });
    await extract(request({ weekId: "week", documentId: "roster" }));
    const saved: LocalWeek = mocks.writeWeek.mock.calls[0][1];
    expect(saved.rosterEstimates?.[0]).toMatchObject({ breakMinutes: null, status: "extracted" });
    expect(saved.rosterEstimates?.[0].reviewReason).toContain("Raw roster cell: 9 - 4");
    expect(saved.shifts).toEqual([]);
    expect(mocks.extract).toHaveBeenCalledWith(expect.objectContaining({
      rosterContext: { weekStarting: "2026-04-06", closeTimes: { monday: "19:30" } }
    }));
  });
  it("preserves a review performed during OCR and does not add another version", async () => {
    const current = { ...week(), rosterEstimates: [{ ...proposal, status: "confirmed" as const, startTime: "10:00", breakMinutes: 30 }] };
    mocks.getWeek.mockReturnValueOnce(week()).mockReturnValueOnce(current);
    mocks.extract.mockResolvedValue({ rows: [extracted], qualityWarnings: [] });
    const response = await extract(request({ weekId: "week", documentId: "roster" }));
    expect(await response.json()).toMatchObject({ createdEstimates: 0 });
    expect(mocks.writeWeek.mock.calls[0][1].rosterEstimates).toEqual(current.rosterEstimates);
  });
  it("lets the operator correct times, while retaining raw readings and audit", async () => {
    expect((await confirm(request({ weekId: "week", estimateId: "proposal", startTime: "10:00", finishTime: "17:00", breakMinutes: 30 }))).status).toBe(200);
    const saved = mocks.writeWeek.mock.calls[0][1].rosterEstimates[0];
    expect(saved).toMatchObject({ startTime: "10:00", finishTime: "17:00", breakMinutes: 30, status: "confirmed", rawFinishTime: "4" });
    expect(saved.reviewReason).toContain("Raw cell: 9 - 4");
    expect(saved.reviewReason).toContain("accepted 10:00–17:00");
  });
});
