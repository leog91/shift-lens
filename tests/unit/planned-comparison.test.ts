import { describe, expect, it } from "vitest";
import { comparePlannedAndActual, summarisePlannedComparison } from "../../src/domain/reconciliation/planned";
import type { LocalWeek } from "../../src/lib/week-data";

const estimate: NonNullable<LocalWeek["rosterEstimates"]>[number] = {
  id: "plan", employeeId: "employee-a", employeeName: "Example A", date: "2026-04-06",
  startTime: "09:00", finishTime: "17:00", breakMinutes: 30,
  status: "confirmed", sourceDocument: "fictional-roster.jpg", rawFinishTime: null, reviewReason: null
};
const actual: LocalWeek["shifts"][number] = {
  id: "actual", employeeId: "employee-a", employeeName: "Example A", date: "2026-04-06",
  startTime: "09:00", finishTime: "18:00", breakMinutes: 30, status: "confirmed"
};
const input = { rosterEstimates: [estimate], rosterAssignments: [], shifts: [actual] };

describe("planned vs actual comparisons", () => {
  it("uses integer minutes and actual minus planned", () => {
    expect(comparePlannedAndActual(input)[0]).toMatchObject({ plannedMinutes: 450, actualMinutes: 510, differenceMinutes: 60 });
    expect(comparePlannedAndActual({ ...input, shifts: [{ ...actual, finishTime: "16:00" }] })[0].differenceMinutes).toBe(-60);
  });
  it("does not treat missing actual records as zero", () => {
    expect(comparePlannedAndActual({ ...input, shifts: [] })[0]).toMatchObject({ actualMinutes: null, differenceMinutes: null });
  });
  it("does not treat missing plans as zero", () => {
    expect(comparePlannedAndActual({ ...input, rosterEstimates: [] })[0]).toMatchObject({ plannedMinutes: null, differenceMinutes: null });
  });
  it("excludes unreviewed proposals and unknown breaks", () => {
    for (const plan of [{ ...estimate, status: "extracted" as const }, { ...estimate, breakMinutes: null }]) {
      expect(comparePlannedAndActual({ ...input, rosterEstimates: [plan] })[0].plannedMinutes).toBeNull();
    }
  });
  it("does not compare partially reviewed actual days", () => {
    expect(comparePlannedAndActual({ ...input, shifts: [actual, { ...actual, id: "uncertain", status: "uncertain" }] })[0].differenceMinutes).toBeNull();
    expect(comparePlannedAndActual({ ...input, shifts: [{ ...actual, uncertainFields: ["finishTime"] }] })[0].actualMinutes).toBeNull();
  });
  it("keeps competing roster versions and duplicate slots out of totals", () => {
    for (const second of [{ ...estimate, id: "duplicate" }, { ...estimate, id: "revision", sourceDocument: "another-roster.jpg" }]) {
      expect(comparePlannedAndActual({ ...input, rosterEstimates: [estimate, second] })[0].plannedMinutes).toBeNull();
    }
  });
  it("sums distinct split shifts from the same roster", () => {
    const split = [{ ...estimate, finishTime: "12:00", breakMinutes: 0 }, { ...estimate, id: "evening", startTime: "17:00", finishTime: "22:00", breakMinutes: 0 }];
    expect(comparePlannedAndActual({ ...input, rosterEstimates: split })[0].plannedMinutes).toBe(480);
  });
  it("does not infer durations for manual-time assignments", () => {
    expect(comparePlannedAndActual({ ...input, rosterAssignments: [{ id: "stock", employeeId: actual.employeeId, employeeName: actual.employeeName, date: actual.date, type: "stock", rawValue: "stock", sourceDocument: "fictional-roster.jpg" }] })[0].differenceMinutes).toBeNull();
  });
  it("summarises matched days instead of subtracting unrelated weekly subtotals", () => {
    const days = comparePlannedAndActual({ ...input, shifts: [actual, { ...actual, id: "second", date: "2026-04-07" }] });
    expect(summarisePlannedComparison(days)[0]).toMatchObject({ plannedMinutes: 450, actualMinutes: 1020, differenceMinutes: 60, comparableDays: 1, recordedDays: 2 });
  });
  it("ignores dismissed rows and handles overnight minutes", () => {
    expect(comparePlannedAndActual({ ...input, shifts: [{ ...actual, status: "dismissed" }] })[0].actualMinutes).toBeNull();
    expect(comparePlannedAndActual({ ...input, rosterEstimates: [{ ...estimate, startTime: "22:00", finishTime: "02:00", breakMinutes: 0 }] })[0].plannedMinutes).toBe(240);
  });
});
