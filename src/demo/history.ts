import { confirmedWorkedMinutes } from "@/domain/reconciliation";
import type { LocalWeek } from "@/lib/week-data";

// Synthetic, deterministic fixtures only. Never derive public demo data from a
// profile, uploaded document, environment variable or hosted snapshot.
export function createDemoHistory(employees: LocalWeek["employees"]): LocalWeek[] {
  const starts = ["2026-01-05", "2026-02-02", "2026-03-02", "2026-04-06", "2026-05-04", "2026-08-03", "2026-08-10", "2026-09-07", "2026-09-14", "2026-10-05", "2026-10-12", "2026-11-02"];
  return starts.map((weekStarting, weekIndex) => {
    const id = `demo-history-${weekStarting}`;
    const shifts: LocalWeek["shifts"] = [];
    const rosterEstimates: NonNullable<LocalWeek["rosterEstimates"]> = [];
    const reviewItems: LocalWeek["reviewItems"] = [];
    const dateAt = (offset: number) => {
      const date = new Date(`${weekStarting}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + offset);
      return date.toISOString().slice(0, 10);
    };
    for (const [personIndex, person] of employees.entries()) {
      const days = personIndex % 2 === 0 ? [0, 2, 4, 6] : [1, 3, 5];
      for (const day of days) {
        const date = dateAt(day);
        const evening = (weekIndex + personIndex + day) % 3 === 0;
        const uncertain = personIndex === employees.length - 1 && day === days[0];
        const startTime = evening ? "16:00" : "09:00";
        const finishTime = evening ? "23:00" : weekIndex % 2 ? "16:30" : "17:00";
        const shiftId = `${id}-${person.id}-${day}`;
        shifts.push({
          id: shiftId, employeeId: person.id, employeeName: person.displayName, date,
          startTime, finishTime: uncertain ? null : finishTime,
          breakMinutes: evening ? 0 : 30, status: uncertain ? "uncertain" : "manually_entered",
          sourceDocument: null, uncertainFields: uncertain ? ["finishTime"] : []
        });
        // Planned and actual data are deliberately independent examples.
        rosterEstimates.push({
          id: `${shiftId}-plan`, employeeId: person.id, employeeName: person.displayName, date,
          startTime, finishTime: evening ? "22:00" : "17:00",
          breakMinutes: 0, sourceDocument: null, status: "manually_entered",
          rawFinishTime: evening ? "22:00" : "17:00",
          reviewReason: "Fictional manually entered plan; no original roster image is attached."
        });
        if (uncertain) reviewItems.push({
          id: `${shiftId}-review`, employeeName: person.displayName,
          filename: "Fictional manual entry (no source image)", reviewType: "finish_time",
          raw: "?", proposed: null, reason: "Fictional incomplete finish time: excluded from confirmed totals."
        });
      }
    }
    // One fictional split day: the gap is not a worked period or a second break.
    const person = employees[0];
    const split = shifts.find(shift => shift.employeeId === person.id && shift.date === dateAt(4))!;
    split.startTime = "09:00";
    split.finishTime = "13:00";
    split.breakMinutes = 0;
    shifts.push({ ...split, id: `${split.id}-evening`, startTime: "17:00", finishTime: "21:00" });
    const splitPlan = rosterEstimates.find(row => row.employeeId === person.id && row.date === split.date)!;
    splitPlan.startTime = "09:00";
    splitPlan.finishTime = "13:00";
    splitPlan.rawFinishTime = "13:00";
    rosterEstimates.push({ ...splitPlan, id: `${splitPlan.id}-evening`, startTime: "17:00", finishTime: "21:00", rawFinishTime: "21:00" });

    const payroll: LocalWeek["payroll"] = employees.slice(0, -1).flatMap((employee, personIndex) => {
      // Missing payroll is a genuine demo state, never a fabricated zero.
      if (personIndex === 2 && weekIndex % 3 === 0) return [];
      const confirmed = shifts.filter(shift => shift.employeeId === employee.id)
        .flatMap(shift => {
          const minutes = confirmedWorkedMinutes(shift);
          return minutes == null ? [] : [{ date: shift.date, minutes }];
        });
      const sundayPaidMinutes = confirmed.filter(row => new Date(`${row.date}T00:00:00Z`).getUTCDay() === 0).reduce((sum, row) => sum + row.minutes, 0);
      const weekdayMinutes = confirmed.filter(row => new Date(`${row.date}T00:00:00Z`).getUTCDay() !== 0).reduce((sum, row) => sum + row.minutes, 0);
      // Arbitrary fictional paid-minute differences demonstrate the comparison;
      // they are not salary, tax, premium or entitlement calculations.
      const ordinaryPaidMinutes = weekdayMinutes + [-30, 0, 15][(weekIndex + personIndex) % 3];
      return [{
        employeeId: employee.id, employeeName: employee.displayName,
        ordinaryPaidMinutes, sundayPaidMinutes, otherPaidMinutes: 0,
        displayedTotalPaidMinutes: ordinaryPaidMinutes + sundayPaidMinutes, verified: true
      }];
    });
    return {
      id, weekStarting, status: "needs_review", employees, documents: [], photoAssignments: [],
      shifts, rosterEstimates, payroll, reviewItems, rosterAssignments: []
    };
  });
}
