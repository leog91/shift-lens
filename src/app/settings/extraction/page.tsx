import { isLocalDataMode } from "@/lib/data-mode";
import { getExtractionConfiguration } from "@/lib/extraction-settings";
import { ExtractionSettingsForm } from "./ExtractionSettingsForm";

export const dynamic = "force-dynamic";

export default function ExtractionSettingsPage() {
  return <section className="space-y-4">
    <h1 className="text-3xl font-bold">Extraction settings</h1>
    {isLocalDataMode() ? <ExtractionSettingsForm configuration={getExtractionConfiguration()} /> : <p>OCR is available in local mode.</p>}
  </section>;
}
