import { DailySheetExtractionSchema, PayslipExtractionSchema, RosterExtractionSchema } from "../schemas";
import type { DocumentExtractor, ExtractionInput } from "./types";
import { legacyOcrConfiguration, OcrProvenanceSchema } from "../ocr-config";

export class PaddleOcrExtractor implements DocumentExtractor {
  readonly providerName = "paddle-ocr";

  constructor(private readonly serviceUrl = process.env.OCR_SERVICE_URL ?? "http://127.0.0.1:8001") {}

  async extractDailySheet(input: ExtractionInput) {
    const body = await this.post("/extract/daily-sheet", input);
    return DailySheetExtractionSchema.parse({ ...body, providerName: this.providerName });
  }

  async extractRoster(input: ExtractionInput) {
    const body = await this.post("/extract/roster", input);
    return RosterExtractionSchema.parse({ ...body, providerName: this.providerName });
  }

  async extractPayslip(input: ExtractionInput) {
    const body = await this.post("/extract/payslip", input);
    return PayslipExtractionSchema.parse({ ...body, providerName: this.providerName });
  }

  private async post(path: string, input: ExtractionInput): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(`${this.serviceUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input)
      });
    } catch {
      throw new Error(`Local OCR service is unavailable at ${this.serviceUrl}. Start it with bun run dev:ocr.`);
    }
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(typeof error?.detail === "string" ? error.detail : `OCR service failed: ${response.status}`);
    }
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("OCR service returned malformed JSON.");
    const result = body as Record<string, unknown>;
    const config = input.configuration;
    if (config && Object.entries(legacyOcrConfiguration).some(([key, value]) => config[key as keyof typeof config] !== value)) {
      const provenance = OcrProvenanceSchema.safeParse(result.provenance);
      if (!provenance.success || Object.entries(config).some(([key, value]) => provenance.data.configuration[key as keyof typeof config] !== value)) {
        throw new Error("The OCR service did not apply the requested configuration. Restart the updated service.");
      }
      if (config.device !== "auto" && provenance.data.executionDevice.split(":")[0] !== config.device) {
        throw new Error(`OCR requested ${config.device} but ran on ${provenance.data.executionDevice}.`);
      }
    }
    return result;
  }
}
