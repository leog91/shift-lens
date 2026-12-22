import { notFound } from "next/navigation";
import { isLocalDataMode } from "@/lib/data-mode";
import { getBusinessWorkflow } from "@/lib/local-settings";
import { BusinessWorkflowForm } from "./BusinessWorkflowForm";

export const dynamic = "force-dynamic";

export default function BusinessSettingsPage() {
  if (!isLocalDataMode()) notFound();
  return <section className="space-y-4">
    <h1 className="text-3xl font-bold">Business settings</h1>
    <BusinessWorkflowForm workflow={getBusinessWorkflow()} />
  </section>;
}
