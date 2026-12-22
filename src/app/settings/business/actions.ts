"use server";

import { revalidatePath } from "next/cache";
import { BusinessWorkflowSchema, rosterWeekdays, type BusinessWorkflow } from "@/lib/business-workflow";
import { requireLocalDataMode } from "@/lib/data-mode";
import { setBusinessWorkflowValue } from "@/lib/local-sqlite-store";

export async function saveBusinessWorkflow(previous: { workflow: BusinessWorkflow; message: string }, form: FormData) {
  requireLocalDataMode();
  const rosterCloseTimes = Object.fromEntries(rosterWeekdays.map(day => [day, form.get(day)]).filter(([, value]) => value !== ""));
  const result = BusinessWorkflowSchema.safeParse({ paidHoursFormat: form.get("paidHoursFormat"), rosterCloseTimes });
  if (!result.success) return { ...previous, message: "Choose a paid-hours format and enter closing times in 24-hour HH:mm or leave them blank." };
  try {
    setBusinessWorkflowValue(result.data);
  } catch (error) {
    return { ...previous, message: error instanceof Error ? error.message : "Unable to save business settings." };
  }
  revalidatePath("/weeks/[weekId]/payroll", "page");
  return { workflow: result.data, message: "Business settings saved." };
}
