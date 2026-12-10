import { workedMinutes } from "../src/domain/reconciliation/time";

interface Times {
  start: string | null;
  finish: string | null;
  breakMinutes: number | null;
}

const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function minutes(row: Times | null) {
  if (!row?.start || !row.finish || !timePattern.test(row.start) || !timePattern.test(row.finish)
      || row.breakMinutes == null || !Number.isInteger(row.breakMinutes)) return null;
  return workedMinutes(row.start, row.finish, row.breakMinutes);
}

const rows: Array<{ expected: Times; actual: Times | null }> = await Bun.stdin.json();
const summary = {
  comparableRows: 0, unavailableRows: 0, expectedMinutes: 0, actualMinutes: 0,
  signedErrorMinutes: 0, absoluteErrorMinutes: 0, overnightRows: 0, overnightAbsoluteErrorMinutes: 0,
  breakErrors: 0
};
for (const { expected, actual } of rows) {
  if (actual && expected.breakMinutes !== actual.breakMinutes) summary.breakErrors++;
  const expectedMinutes = minutes(expected);
  const actualMinutes = minutes(actual);
  if (expectedMinutes == null || actualMinutes == null) {
    summary.unavailableRows++;
    continue;
  }
  const delta = actualMinutes - expectedMinutes;
  summary.comparableRows++;
  summary.expectedMinutes += expectedMinutes;
  summary.actualMinutes += actualMinutes;
  summary.signedErrorMinutes += delta;
  summary.absoluteErrorMinutes += Math.abs(delta);
  if (expected.start! > expected.finish! || actual!.start! > actual!.finish!) {
    summary.overnightRows++;
    summary.overnightAbsoluteErrorMinutes += Math.abs(delta);
  }
}
console.log(JSON.stringify({
  ...summary,
  signedErrorMinutes: summary.comparableRows ? summary.signedErrorMinutes : null,
  absoluteErrorMinutes: summary.comparableRows ? summary.absoluteErrorMinutes : null,
  overnightAbsoluteErrorMinutes: summary.overnightRows ? summary.overnightAbsoluteErrorMinutes : null,
}));
