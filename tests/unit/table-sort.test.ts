import { describe, expect, it } from "vitest";
import { sortTableRows } from "@/lib/table-sort";

describe("insight table sorting", () => {
  it("sorts raw numbers rather than formatted labels, without changing the source", () => {
    const rows = [{ minutes: 120 }, { minutes: 30 }, { minutes: 600 }];
    expect(sortTableRows(rows, row => row.minutes, "asc").map(row => row.minutes)).toEqual([30, 120, 600]);
    expect(sortTableRows(rows, row => row.minutes, "desc").map(row => row.minutes)).toEqual([600, 120, 30]);
    expect(rows.map(row => row.minutes)).toEqual([120, 30, 600]);
  });
  it("sorts names alphabetically in both directions", () => {
    expect(sortTableRows(["Casey", "alex", "Morgan"], row => row, "asc")).toEqual(["alex", "Casey", "Morgan"]);
    expect(sortTableRows(["Casey", "alex", "Morgan"], row => row, "desc")).toEqual(["Morgan", "Casey", "alex"]);
  });
  it("keeps unknown dates last in either direction", () => {
    const rows = [null, "2026-06-01", "2026-07-01"];
    expect(sortTableRows(rows, row => row, "asc")).toEqual(["2026-06-01", "2026-07-01", null]);
    expect(sortTableRows(rows, row => row, "desc")).toEqual(["2026-07-01", "2026-06-01", null]);
  });
  it("preserves the existing ranking when sort values are equal", () => {
    const rows = [{ id: "first", days: 2 }, { id: "second", days: 2 }];
    expect(sortTableRows(rows, row => row.days, "desc").map(row => row.id)).toEqual(["first", "second"]);
  });
});
