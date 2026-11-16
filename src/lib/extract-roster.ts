import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PaddleOcrExtractor } from "@/extraction/providers/paddle-ocr";
import { requireLocalDataMode } from "./data-mode";
import { localProfilePath } from "./local-profile";
import { writeWeekById } from "./local-week-store";
import { rosterCloseTimes } from "./roster-rules";
import { getWeekData } from "./week-data";
import { protectRosterRefresh, rosterDayKey } from "./roster-refresh";
import { saveRosterCheckpoint } from "./roster-extraction-state";

const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export async function extractRosterProposals(input: { weekId: string; documentId: string }) {
  requireLocalDataMode();
  const week = getWeekData(input.weekId);
  if (week.id !== input.weekId) throw new Error("Week was not found.");
  const document = week.documents.find(item => item.id === input.documentId && item.documentType === "roster");
  if (!document) throw new Error("Roster was not found.");
  const filePath = localProfilePath(document.path);
  if (!existsSync(filePath)) throw new Error("Local roster image was not found.");
  const serviceUrl = process.env.OCR_SERVICE_URL ?? "http://127.0.0.1:8001";
  const health = await fetch(`${serviceUrl}/health`, { signal: AbortSignal.timeout(120000) }).catch(() => null);
  if (!health?.ok || !(await health.json() as { ocrEngineAvailable?: boolean }).ocrEngineAvailable) throw new Error("Local OCR service is unavailable. Start it with bun run dev:ocr.");
  const extraction = await new PaddleOcrExtractor(serviceUrl).extractRoster({
    filePath, mimeType: document.path.endsWith(".png") ? "image/png" : document.path.endsWith(".webp") ? "image/webp" : "image/jpeg",
    expectedDate: week.weekStarting, knownEmployees: week.employees,
    rosterContext: { weekStarting: week.weekStarting, closeTimes: rosterCloseTimes() }
  });
  if (!extraction.rows.length) {
    saveRosterCheckpoint({ ...input, filename: document.filename, extraction, createdEstimates: 0, createdAssignments: 0 });
    return { ok: true, createdEstimates: 0, createdAssignments: 0, qualityWarnings: [...extraction.qualityWarnings, "No usable rows found; existing planned data was left unchanged."] };
  }
  const currentWeek = getWeekData(input.weekId);
  const currentDocument = currentWeek.documents.find(item => item.id === document.id && item.documentType === "roster" && item.path === document.path);
  if (currentWeek.id !== input.weekId || !currentDocument || currentWeek.weekStarting !== week.weekStarting) throw new Error("Roster assignment changed during extraction. Review it and try again.");
  const { retained, protectedDays } = protectRosterRefresh(week.rosterEstimates ?? [], currentWeek.rosterEstimates ?? [], document.filename);
  const assignments = (currentWeek.rosterAssignments ?? []).filter(assignment => assignment.sourceDocument !== document.filename || protectedDays.has(rosterDayKey(assignment)));
  let createdEstimates = 0, createdAssignments = 0;
  for (const row of extraction.rows) {
    const employee = row.matchedEmployeeId ? currentWeek.employees.find(item => item.id === row.matchedEmployeeId) : undefined;
    if (employee && row.date && protectedDays.has(rosterDayKey({ employeeId: employee.id, date: row.date }))) continue;
    if (employee && row.date && row.assignmentType) {
      assignments.push({ id: `roster-assignment-${randomUUID()}`, employeeId: employee.id, employeeName: employee.displayName, date: row.date, type: row.assignmentType, rawValue: row.rawRosterCell ?? row.assignmentType, sourceDocument: document.filename });
      createdAssignments++;
      continue;
    }
    // An explicit null normalisation means ambiguous, not permission to fall
    // back to an apparently clock-like raw token.
    const startTime = row.start?.normalisedValue !== undefined ? row.start.normalisedValue : row.start?.rawValue;
    const finishTime = row.finish?.normalisedValue !== undefined ? row.finish.normalisedValue : row.finish?.rawValue;
    if (!employee || !row.date || !startTime || !finishTime || !timePattern.test(startTime) || !timePattern.test(finishTime)) continue;
    if (retained.some(estimate => estimate.sourceDocument === document.filename && estimate.employeeId === employee.id && estimate.date === row.date && estimate.startTime === startTime && estimate.finishTime === finishTime)) continue;
    retained.push({
      id: `roster-ocr-${randomUUID()}`, employeeId: employee.id, employeeName: employee.displayName, date: row.date,
      startTime, finishTime, breakMinutes: null, sourceDocument: document.filename, status: "extracted",
      rawFinishTime: row.finish?.rawValue ?? null,
      reviewReason: [
        `Raw employee: ${row.rawEmployeeName ?? "unknown"}. Raw roster cell: ${row.rawRosterCell ?? `${row.start?.rawValue ?? "?"} - ${row.finish?.rawValue ?? "?"}`}.`,
        ...row.reviewReasons, ...currentDocument.qualityWarnings.filter(warning => /inferred|confirmation required/i.test(warning)),
        "Break must be entered or explicitly confirmed as zero before comparison."
      ].join(" ")
    });
    createdEstimates++;
  }
  writeWeekById(currentWeek.id, {
    ...currentWeek, rosterEstimates: retained, rosterAssignments: assignments,
    documents: currentWeek.documents.map(item => item.id === currentDocument.id ? {
      ...item, qualityWarnings: [
        ...item.qualityWarnings.filter(warning => !warning.startsWith("Roster OCR:") && warning !== "Roster rows have not been extracted or confirmed." && warning !== "Assigned from photo inbox; rows still need manual extraction and confirmation before totals."),
        ...extraction.qualityWarnings
      ]
    } : item)
  });
  saveRosterCheckpoint({ ...input, filename: document.filename, extraction, createdEstimates, createdAssignments });
  return { ok: true, createdEstimates, createdAssignments, qualityWarnings: extraction.qualityWarnings };
}
