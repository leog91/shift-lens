import { describe, expect, it } from "vitest";
import type { LocalWeek } from "@/lib/week-data";
import { buildShiftInsights, insightRange } from "@/domain/reconciliation/shift-insights";
import { missingSheetMessages } from "@/lib/missing-sheets-message";

function shift(employeeId: string, date: string, startTime: string, finishTime: string, extra = {}): LocalWeek["shifts"][number] {
  return { id: `${employeeId}-${date}-${startTime}`, employeeId, employeeName: `Fictional ${employeeId}`, date, startTime, finishTime, breakMinutes: 30, status: "confirmed", ...extra };
}
function week(shifts: LocalWeek["shifts"] = []): LocalWeek {
  return { id: "fictional-week", weekStarting: "2026-11-09", status: "open", documents: [], photoAssignments: [], employees: ["a", "b", "c"].map(id => ({ id, displayName: `Fictional ${id}`, aliases: [] })), shifts, payroll: [], reviewItems: [] };
}
const options = { basis: "actual" as const, period: "all" as const, month: "2026-11", asOf: "2026-11-16" };

describe("shift insights", () => {
  it("counts actual clock overlap, not just coworkers on the same day", () => {
    const result = buildShiftInsights([week([shift("a", "2026-11-09", "09:00", "16:00"), shift("b", "2026-11-09", "12:00", "18:00"), shift("c", "2026-11-09", "18:00", "23:00")])], options);
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]).toMatchObject({ sharedDays: 1, overlapMinutes: 240 });
    expect(result.daily[0]).toMatchObject({ headcount: 3, peak: 2 });
  });
  it("merges duplicate evidence and split shifts before overlap calculations", () => {
    const a = shift("a", "2026-11-09", "09:00", "12:00");
    const result = buildShiftInsights([week([a, { ...a, id: "copy" }, shift("a", "2026-11-09", "14:00", "18:00"), shift("b", "2026-11-09", "11:00", "16:00")])], options);
    expect(result.pairs[0]).toMatchObject({ sharedDays: 1, overlapMinutes: 180 });
    expect(result.people.find(p => p.employeeId === "a")?.recordedDays).toBe(1);
  });
  it("splits overnight clocks onto the correct calendar date", () => {
    const result = buildShiftInsights([week([shift("a", "2026-11-09", "22:00", "02:00"), shift("b", "2026-11-10", "01:00", "03:00")])], options);
    expect(result.pairs[0].overlapMinutes).toBe(60);
    expect(result.daily.map(d => [d.date, d.headcount])).toEqual([["2026-11-09", 1], ["2026-11-10", 2]]);
    expect(result.people.find(p => p.employeeId === "a")?.patterns.overnight).toBe(1);
  });
  it("excludes uncertain, dismissed and unknown-break records", () => {
    const result = buildShiftInsights([week([
      shift("a", "2026-11-09", "09:00", "16:00", { status: "uncertain" }),
      shift("b", "2026-11-09", "09:00", "16:00", { breakMinutes: null }),
      shift("c", "2026-11-09", "09:00", "16:00", { uncertainFields: ["finishTime"] })
    ])], options);
    expect(result.daily).toEqual([]);
    expect(result.excluded).toBe(3);
    expect(result.staffing[5]).toMatchObject({ observedDays: 0, min: null, max: null });
  });
  it("does not mix planned proposals with confirmed actual records", () => {
    const w = week([shift("a", "2026-11-09", "09:00", "16:00")]);
    w.rosterEstimates = [{ id: "plan", employeeId: "b", employeeName: "Fictional b", date: "2026-11-09", startTime: "09:00", finishTime: "16:00", breakMinutes: 0, sourceDocument: "fictional.jpg", status: "extracted", rawFinishTime: "4", reviewReason: "Needs review" }];
    expect(buildShiftInsights([w], options).daily[0].headcount).toBe(1);
    expect(buildShiftInsights([w], { ...options, basis: "planned" }).daily).toEqual([]);
    w.rosterEstimates[0].status = "confirmed";
    expect(buildShiftInsights([w], { ...options, basis: "planned" }).daily[0].employeeNames).toEqual(["Fictional b"]);
  });
  it("uses a new person's observed weeks, not weeks before their records began", () => {
    const w = week(["2026-10-26", "2026-11-02", "2026-11-09"].map(date => shift("a", date, "09:00", "16:00")));
    const person = buildShiftInsights([w], options).people.find(p => p.employeeId === "a")!;
    expect(person.observedWeeks).toBe(3);
    expect(person.likely[0]).toMatchObject({ frequencyPercent: 100, occurrences: 3, typicalTimes: "09:00–16:00", date: "2026-11-23" });
    expect(person.firstSeen).toBe("2026-10-26");
  });
  it("does not issue current predictions from stale records or small samples", () => {
    const old = week(["2026-07-06", "2026-07-13", "2026-07-20"].map(date => shift("a", date, "09:00", "16:00")));
    expect(buildShiftInsights([old], options).people.find(p => p.employeeId === "a")?.likely[0].frequencyPercent).toBeNull();
    expect(buildShiftInsights([week([shift("a", "2026-11-09", "09:00", "16:00")])], options).people[0].likely[0].frequencyPercent).toBeNull();
  });
  it("does not claim a typical time when every observed clock pattern differs", () => {
    const w = week(["2026-10-26", "2026-11-02", "2026-11-09"].map((date, index) => shift("a", date, `${9 + index}:00`, "16:00")));
    expect(buildShiftInsights([w], options).people[0].likely[0].typicalTimes).toBeNull();
  });
  it("handles month and trailing-three-month boundaries deterministically", () => {
    expect(insightRange("three_months", "", "2026-05-31").from).toBe("2026-02-28");
    expect(insightRange("month", "2026-02", "2026-11-16")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });
  it("limits selected-week staffing and shift starts across a month boundary", () => {
    const records = week([
      shift("a", "2026-11-29", "22:00", "02:00"),
      shift("b", "2026-11-30", "01:00", "04:00"),
      shift("b", "2026-12-06", "22:00", "02:00"),
      shift("c", "2026-12-07", "01:00", "04:00")
    ]);
    const result = buildShiftInsights([records], { ...options, period: "week", weekStarting: "2026-11-30", asOf: "2026-12-08" });
    expect(result.range).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(result.daily.map(d => d.date)).toEqual(["2026-11-30", "2026-12-06"]);
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]).toMatchObject({ employeeIds: ["a", "b"], overlapMinutes: 60 });
    expect(result.people.map(person => [person.employeeId, person.recordedDays])).toEqual([["a", 0], ["b", 2], ["c", 0]]);
    expect(insightRange("week", "", "2026-12-03", "2026-11-30").to).toBe("2026-12-03");
  });
  it("does not turn invalid dates or outstanding actual reviews into statistics", () => {
    const w = week([shift("a", "2026-02-31", "09:00", "16:00"), shift("b", "2026-11-09", "09:00", "16:00")]);
    w.reviewItems.push({ id: "review", employeeName: "Fictional b", filename: "fictional.jpg", reviewType: "actual_hours", raw: "?", proposed: null, reason: "Needs checking" });
    expect(buildShiftInsights([w], options).daily).toEqual([]);
  });
  it("classifies early-night starts separately from morning starts", () => {
    const result = buildShiftInsights([week([shift("a", "2026-11-09", "02:00", "08:00")])], options);
    expect(result.people[0].patterns).toMatchObject({ morning: 0, evening: 1 });
  });
});

describe("missing daily-sheet messages", () => {
  it("requests absent paper dates, not unconfirmed hours or future dates", () => {
    const w = week();
    w.documents = [
      { id: "paper", documentType: "daily_sheet", documentDate: "2026-11-09", filename: "fictional.jpg", path: "fictional.jpg", qualityWarnings: [] },
      { id: "roster", documentType: "roster", documentDate: "2026-11-10", filename: "fictional-roster.jpg", path: "fictional-roster.jpg", qualityWarnings: [] }
    ];
    const result = missingSheetMessages([w], "2026-11-09", "2026-11-15", "2026-11-10");
    expect(result.missingDays).toBe(1);
    expect(result.messages[0]).toContain("2026-11-10");
    expect(result.messages[0]).not.toContain("2026-11-11");
    expect(result.messages[0]).not.toContain("Fictional a");
  });
  it("flags undated papers and splits long requests into short copyable messages", () => {
    const weeks = Array.from({ length: 80 }, (_, index) => ({ ...week(), id: `week-${index}`, weekStarting: new Date(Date.UTC(2025, 0, 6 + index * 7)).toISOString().slice(0, 10) }));
    weeks[0].documents.push({ id: "unknown", documentType: "daily_sheet", documentDate: null, filename: "fictional.jpg", path: "fictional.jpg", qualityWarnings: [] });
    const result = missingSheetMessages(weeks, "2025-01-01", "2027-01-01", "2027-01-01");
    expect(result.undated).toBe(true);
    expect(result.messages.length).toBeGreaterThan(1);
    expect(result.messages.every(message => message.length <= 3500)).toBe(true);
  });
  it("does not request a paper already uploaded under another copy of a week", () => {
    const a = week(), b = week();
    b.documents.push({ id: "paper", documentType: "daily_sheet", documentDate: "2026-11-09", filename: "fictional.jpg", path: "fictional.jpg", qualityWarnings: [] });
    expect(missingSheetMessages([a, b], "2026-11-09", "2026-11-09", "2026-11-10").missingDays).toBe(0);
  });
});
