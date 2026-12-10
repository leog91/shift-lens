import { legacyOcrConfiguration, OcrConfigurationSchema } from "@/extraction/ocr-config";
import { requireLocalDataMode } from "./data-mode";
import { getExtractionSettingsValue } from "./local-sqlite-store";

export function getExtractionConfiguration() {
  requireLocalDataMode();
  const parsed = OcrConfigurationSchema.safeParse(getExtractionSettingsValue());
  return parsed.success ? parsed.data : legacyOcrConfiguration;
}
