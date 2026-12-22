import { isLocalDataMode } from "./data-mode";
import { getBusinessWorkflowValue, getLocalSettingsValue } from "./local-sqlite-store";
import { BusinessWorkflowSchema, restaurantWorkflow } from "./business-workflow";

export function getBusinessWorkflow() {
  const parsed = BusinessWorkflowSchema.safeParse(getBusinessWorkflowValue());
  return parsed.success ? parsed.data : restaurantWorkflow;
}

interface LocalSettings {
  priorityEmployeeId?: string;
}

export function getLocalSettings(): LocalSettings {
  if (!isLocalDataMode()) return {};
  const value: unknown = getLocalSettingsValue();
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const priorityEmployeeId = "priorityEmployeeId" in value && typeof value.priorityEmployeeId === "string" ? value.priorityEmployeeId : undefined;
  return { priorityEmployeeId };
}
