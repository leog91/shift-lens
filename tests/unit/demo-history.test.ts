import { describe, expect, test } from "vitest";
import { demoWeeks } from "@/demo/seed";
import { createDemoHistory } from "@/demo/history";
import { hoursHistory } from "@/lib/hours-history";
import { comparePlannedAndActual } from "@/domain/reconciliation/planned";
import { confirmedWorkedMinutes } from "@/domain/reconciliation";
import { weekDates } from "@/lib/week-coverage";

describe("expanded fictional demo", () => {
  test("provides deterministic history without changing the original guided examples", () => {
    expect(demoWeeks).toHaveLength(16);
    expect(new Set(demoWeeks.map(week => week.id)).size).toBe(16);
    const original = demoWeeks.find(week => week.id === "demo-week-28")!;
    expect(original.employees).toHaveLength(8);
    expect(original.shifts).toHaveLength(7);
    expect(original.documents).toHaveLength(5);
    const generated = createDemoHistory(original.employees);
    expect(createDemoHistory(original.employees)).toEqual(generated);
    expect(hoursHistory(demoWeeks, "month")).toHaveLength(11);
    expect(hoursHistory(demoWeeks, "week", "employee-alex-example")).toHaveLength(16);
  });

  test("manual history has honest missing evidence, valid dates and unique shifts", () => {
    const generated = demoWeeks.filter(week => week.id.startsWith("demo-history-"));
    const shiftIds = generated.flatMap(week => week.shifts.map(shift => shift.id));
    expect(new Set(shiftIds).size).toBe(shiftIds.length);
    for (const week of generated) {
      expect(week.documents).toEqual([]);
      const dates = weekDates(week.weekStarting);
      for (const shift of week.shifts) {
        expect(dates).toContain(shift.date);
        expect(shift.sourceDocument).toBeNull();
        if (shift.status === "uncertain") {
          expect(shift.finishTime).toBeNull();
          expect(confirmedWorkedMinutes(shift)).toBeNull();
        } else {
          expect(Number.isInteger(confirmedWorkedMinutes(shift))).toBe(true);
        }
      }
      expect(week.reviewItems).toHaveLength(1);
      for (const paid of week.payroll) {
        expect(paid.verified).toBe(true);
        if (paid.ordinaryPaidMinutes === null) throw new Error("Demo payroll should retain its breakdown.");
        expect(paid.ordinaryPaidMinutes).toBeGreaterThanOrEqual(0);
        expect(paid.displayedTotalPaidMinutes).toBe(paid.ordinaryPaidMinutes + paid.sundayPaidMinutes + paid.otherPaidMinutes);
      }
    }
    expect(generated.some(week => week.payroll.some(row => (row.sundayPaidMinutes ?? 0) > 0))).toBe(true);
    expect(generated.some(week => comparePlannedAndActual(week).some(row => row.differenceMinutes !== null && row.differenceMinutes !== 0))).toBe(true);
    expect(generated.every(week => week.payroll.length < week.employees.length)).toBe(true);
  });

  test("the illustrated July roster compares reviewed plans without confirming uncertain actuals", () => {
    const week = demoWeeks.find(week => week.id === "demo-week-28")!;
    const days = comparePlannedAndActual(week);
    expect(days.find(day => day.employeeName === "Alex Example" && day.date === "2026-07-06"))
      .toMatchObject({ plannedMinutes: 480, actualMinutes: 450, differenceMinutes: -30 });
    expect(days.find(day => day.employeeName === "Jordan Fiction"))
      .toMatchObject({ plannedMinutes: 480, actualMinutes: null, differenceMinutes: null });
  });
});
