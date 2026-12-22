import { employeeLabelKey } from "@/domain/reconciliation/matching";
import { belongsToDocument } from "./merge-ocr-shifts";
import type { LocalWeek } from "./week-data";

export function parseConfirmedPaidHours(value: string): number | null {
  const trimmed = value.trim();
  if (/^\d{1,3}:\d{2}$/.test(trimmed)) {
    const [hours, minutes] = trimmed.split(":").map(Number);
    if (minutes > 59) return null;
    return hours * 60 + minutes;
  }
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.round(Number(trimmed) * 60);
  }
  return null;
}

export function applyReviewConfirmation(week: LocalWeek, reviewItemId: string, confirmedValue: string): LocalWeek {
  const item = week.reviewItems.find((reviewItem) => reviewItem.id === reviewItemId);
  if (!item) throw new Error("Review item was not found.");

  if (item.reviewType === "employee_name") {
    const alias = item.raw?.trim() ?? "";
    const aliasKey = employeeLabelKey(alias);
    const matches = week.employees.filter(person => person.displayName === confirmedValue.trim());
    const [employee] = matches;
    if (!aliasKey || matches.length !== 1 || confirmedValue.trim() !== item.proposed || employee.displayName !== item.employeeName) {
      throw new Error("Confirm the proposed employee for this source label.");
    }

    const hasLabel = (person: LocalWeek["employees"][number]) =>
      [person.displayName, ...person.aliases].some(value => employeeLabelKey(value) === aliasKey);
    if (week.employees.some(person => person.id !== employee.id && hasLabel(person))) {
      throw new Error("That label already belongs to another employee.");
    }

    const documents = week.documents.filter(document => document.documentType === "daily_sheet" &&
      (item.documentPath ? document.path === item.documentPath : document.filename === item.filename));
    if (documents.length !== 1) throw new Error("The daily sheet for this name review could not be identified.");
    const [document] = documents;
    const isSourceShift = (shift: LocalWeek["shifts"][number]) => shift.employeeId === employee.id &&
      belongsToDocument(shift, document) && (!shift.extraction?.rawEmployeeName || employeeLabelKey(shift.extraction.rawEmployeeName) === aliasKey);
    if (!week.shifts.some(isSourceShift)) throw new Error("The shift for this name review could not be identified.");

    return {
      ...week,
      employees: hasLabel(employee) ? week.employees : week.employees.map(person =>
        person.id === employee.id ? { ...person, aliases: [...person.aliases, alias] } : person),
      shifts: week.shifts.map(shift => isSourceShift(shift) && shift.uncertainFields?.includes("employeeName")
        ? { ...shift, uncertainFields: shift.uncertainFields.filter(field => field !== "employeeName") }
        : shift),
      reviewItems: week.reviewItems.filter(reviewItem => reviewItem.id !== reviewItemId)
    };
  }

  if (item.reviewType === "break_minutes") {
    if (!/^\d+$/.test(confirmedValue.trim())) throw new Error("Break must be an integer number of minutes.");
    const breakMinutes = Number(confirmedValue.trim());
    if (breakMinutes < 0) throw new Error("Break cannot be negative.");
    return {
      ...week,
      // A confirmed break belongs to one person's row. It is not a confirmation
      // of the row itself, so the status stays until that row is confirmed.
      shifts: week.shifts.map((shift) => shift.sourceDocument === item.filename && shift.employeeName === item.employeeName ? { ...shift, breakMinutes } : shift),
      reviewItems: week.reviewItems.filter((reviewItem) => reviewItem.id !== reviewItemId)
    };
  }

  if (item.reviewType === "paid_hours") {
    const minutes = parseConfirmedPaidHours(confirmedValue);
    if (minutes == null) throw new Error("Paid hours must be a clear decimal hour value or HH:mm value.");
    return {
      ...week,
      payroll: week.payroll.map((entry) => entry.employeeName === item.employeeName && entry.ordinaryPaidMinutes !== null ? {
        ...entry,
        ordinaryPaidMinutes: minutes,
        verified: false,
        displayedTotalPaidMinutes: minutes + entry.sundayPaidMinutes + entry.otherPaidMinutes
      } : entry),
      reviewItems: week.reviewItems.filter((reviewItem) => reviewItem.id !== reviewItemId)
    };
  }

  throw new Error("This review item type cannot be confirmed yet.");
}
