import { z } from "zod";

export const ocrModels = {
  legacy: "Legacy PaddleOCR (installed English defaults)",
  "pp-ocrv5-english": "PP-OCRv5 (server detection, English mobile recognition)",
  "pp-ocrv6-medium": "PP-OCRv6 medium"
} as const;

export const OcrConfigurationSchema = z.strictObject({
  model: z.enum(Object.keys(ocrModels) as Array<keyof typeof ocrModels>).default("legacy"),
  device: z.enum(["auto", "cpu", "gpu"]).default("auto"),
  preprocessing: z.enum(["document-default", "original", "enhanced"]).default("document-default")
});
export type OcrConfiguration = z.infer<typeof OcrConfigurationSchema>;
export const legacyOcrConfiguration = OcrConfigurationSchema.parse({});

export const OcrProvenanceSchema = z.object({
  configuration: OcrConfigurationSchema,
  runtime: z.string(),
  method: z.string(),
  executionDevice: z.string(),
  effectivePreprocessing: z.string(),
  detectionModel: z.string().nullable(),
  recognitionModel: z.string().nullable(),
  versions: z.record(z.string(), z.string()),
  cpuThreads: z.number().int(),
  modelArtifacts: z.record(z.string(), z.object({ bytes: z.number().int(), sha256: z.string() })).optional()
});
export type OcrProvenance = z.infer<typeof OcrProvenanceSchema>;
