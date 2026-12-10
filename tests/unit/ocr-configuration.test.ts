import { afterEach, describe, expect, it, vi } from "vitest";
import { legacyOcrConfiguration, OcrConfigurationSchema } from "@/extraction/ocr-config";
import { PaddleOcrExtractor } from "@/extraction/providers/paddle-ocr";

const input = { filePath: "/fictional/page.png", mimeType: "image/png" };
const daily = { documentType: "daily_sheet", date: null, rows: [], qualityWarnings: [] };
const configuration = OcrConfigurationSchema.parse({ model: "pp-ocrv6-medium", device: "gpu" });
const provenance = {
  configuration, runtime: "paddle-static", method: "coordinate-table", executionDevice: "gpu:0",
  effectivePreprocessing: "enhanced", detectionModel: "PP-OCRv6_medium_det", recognitionModel: "PP-OCRv6_medium_rec",
  versions: { paddleocr: "3.7.0" }, cpuThreads: 2
};

afterEach(() => vi.unstubAllGlobals());

describe("Paddle extraction configuration", () => {
  it("accepts a legacy response from an older local service", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(daily)));
    await expect(new PaddleOcrExtractor().extractDailySheet({ ...input, configuration: legacyOcrConfiguration }))
      .resolves.toMatchObject({ providerName: "paddle-ocr" });
  });

  it("sends the selected configuration and retains actual execution provenance", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ ...daily, provenance }));
    vi.stubGlobal("fetch", fetch);
    await expect(new PaddleOcrExtractor().extractDailySheet({ ...input, configuration })).resolves.toMatchObject({ provenance });
    expect(JSON.parse(fetch.mock.calls[0][1].body).configuration).toEqual(configuration);
  });

  it("rejects a service that ignores an explicit configuration or silently changes devices", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(daily))
      .mockResolvedValueOnce(Response.json({ ...daily, provenance: { ...provenance, executionDevice: "cpu" } }));
    vi.stubGlobal("fetch", fetch);
    const extractor = new PaddleOcrExtractor();
    await expect(extractor.extractDailySheet({ ...input, configuration })).rejects.toThrow("did not apply");
    await expect(extractor.extractDailySheet({ ...input, configuration })).rejects.toThrow("requested gpu but ran on cpu");
  });
});
