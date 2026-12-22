import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireLocalDataMode } from "@/lib/data-mode";
import { updateLocalWeek } from "@/lib/local-sqlite-store";
import { paidHoursSchema } from "@/lib/paid-hours-schema";

const minutes = z.number().int().nonnegative().max(100_000);
const UpsertPayrollSchema = z.object({
  weekId: z.string().min(1),
  employeeId: z.string().min(1),
  verified: z.boolean().default(false)
}).and(paidHoursSchema(minutes));

export async function POST(request: NextRequest) {
  try {
    requireLocalDataMode();
    const input = UpsertPayrollSchema.parse(await request.json());
    updateLocalWeek(input.weekId, week => {
      const employee = week.employees.find(item => item.id === input.employeeId);
      if (!employee) throw new Error("Employee was not found.");
      const existing = week.payroll.find(item => item.employeeId === employee.id);
      if (existing && (existing.ordinaryPaidMinutes === null) !== (input.ordinaryPaidMinutes === null)) {
        throw new Error("This paid-hours entry already exists in another format. Reload the page before editing it.");
      }
      const entry = { ...input, employeeName: employee.displayName };
      return { ...week, payroll: [...week.payroll.filter(item => item.employeeId !== employee.id), entry] };
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unable to save payroll entry." }, { status: 400 });
  }
}
