import { describe, expect, it } from "vitest";
import { protectRosterRefresh } from "../../src/lib/roster-refresh";
import type { LocalWeek } from "../../src/lib/week-data";

const row: NonNullable<LocalWeek["rosterEstimates"]>[number] = {
  id: "fictional-proposal", employeeId: "example", employeeName: "Example", date: "2026-04-06",
  startTime: "09:00", finishTime: "16:00", breakMinutes: null, status: "extracted",
  sourceDocument: "fictional-roster.jpg", rawFinishTime: "4", reviewReason: "Needs checking"
};

describe("roster refresh protection", () => {
  it("replaces unchanged unreviewed proposals", () => {
    expect(protectRosterRefresh([row], [row], row.sourceDocument!).retained).toEqual([]);
  });
  it.each(["confirmed", "manually_entered"] as const)("preserves %s days and their split-shift proposals", status => {
    const reviewed = { ...row, status };
    const split = { ...row, id: "split", startTime: "18:00", finishTime: "22:00" };
    const result = protectRosterRefresh([row, split], [reviewed, split], row.sourceDocument!);
    expect(result.retained).toEqual([reviewed, split]);
    expect(result.protectedDays.has("example|2026-04-06")).toBe(true);
  });
  it("preserves unconfirmed edits made during extraction", () => {
    const edited = { ...row, startTime: "10:00" };
    expect(protectRosterRefresh([row], [edited], row.sourceDocument!).retained).toEqual([edited]);
  });
  it("preserves new rows entered during extraction", () => {
    expect(protectRosterRefresh([], [row], row.sourceDocument!).retained).toEqual([row]);
  });
  it("does not touch other roster documents", () => {
    expect(protectRosterRefresh([row], [row], "another.jpg").retained).toEqual([row]);
  });
  it("preserves vision-assisted transcriptions rather than dropping them on an OCR rescan", () => {
    const transcribed = { ...row, id: "roster-vision-fictional" };
    expect(protectRosterRefresh([transcribed], [transcribed], row.sourceDocument!).retained).toEqual([transcribed]);
  });
});
