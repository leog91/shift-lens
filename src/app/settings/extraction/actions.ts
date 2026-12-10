"use server";

import { legacyOcrConfiguration, OcrConfigurationSchema, OcrProvenanceSchema, type OcrConfiguration } from "@/extraction/ocr-config";
import { requireLocalDataMode } from "@/lib/data-mode";
import { setExtractionSettingsValue } from "@/lib/local-sqlite-store";

interface State {
  saved: OcrConfiguration;
  selection: OcrConfiguration;
  revision: number;
  message?: string;
}

export async function updateExtractionSettings(previous: State, form: FormData): Promise<State> {
  requireLocalDataMode();
  const intent = form.get("intent");
  if (intent === "reset") {
    setExtractionSettingsValue(legacyOcrConfiguration);
    return { saved: legacyOcrConfiguration, selection: legacyOcrConfiguration, revision: previous.revision + 1, message: "Legacy defaults restored." };
  }
  const parsed = OcrConfigurationSchema.safeParse({
    model: form.get("model"), device: form.get("device"), preprocessing: form.get("preprocessing")
  });
  if (!parsed.success) return { ...previous, message: "Choose a supported OCR configuration." };
  if (intent === "save") {
    setExtractionSettingsValue(parsed.data);
    return { saved: parsed.data, selection: parsed.data, revision: previous.revision + 1, message: "Default saved for future extractions." };
  }
  if (intent !== "test") return { ...previous, message: "Unknown settings action." };
  const tested = { ...previous, selection: parsed.data, revision: previous.revision + 1 };
  try {
    const url = process.env.OCR_SERVICE_URL ?? "http://127.0.0.1:8001";
    const response = await fetch(`${url}/capabilities/test`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(parsed.data), signal: AbortSignal.timeout(120_000)
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) return { ...tested, message: `Unavailable: ${typeof body?.detail === "string" ? body.detail : `service returned ${response.status}`}` };
    const probe = OcrProvenanceSchema.parse(body);
    return { ...tested, message: `Available on ${probe.executionDevice}: ${probe.detectionModel ?? "detection model unknown"} + ${probe.recognitionModel ?? "recognition model unknown"} (${probe.runtime}, PaddleOCR ${probe.versions.paddleocr ?? "version unknown"}).` };
  } catch {
    return { ...tested, message: "Could not test the OCR service. Start it with bun run dev:ocr and check its logs." };
  }
}
