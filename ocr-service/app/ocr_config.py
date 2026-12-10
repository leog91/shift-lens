from typing import Literal

from pydantic import BaseModel, ConfigDict


MODEL_PAIRS = {
    "pp-ocrv5-english": ("PP-OCRv5_server_det", "en_PP-OCRv5_mobile_rec"),
    "pp-ocrv6-medium": ("PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"),
}


class OcrConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    model: Literal["legacy", "pp-ocrv5-english", "pp-ocrv6-medium"] = "legacy"
    device: Literal["auto", "cpu", "gpu"] = "auto"
    preprocessing: Literal["document-default", "original", "enhanced"] = "document-default"

    def effective_preprocessing(self, default: str) -> str:
        return default if self.preprocessing == "document-default" else self.preprocessing


class OcrProvenance(BaseModel):
    configuration: OcrConfig
    runtime: str
    method: str
    executionDevice: str
    effectivePreprocessing: str
    detectionModel: str | None
    recognitionModel: str | None
    versions: dict[str, str]
    cpuThreads: int
    modelArtifacts: dict[str, dict] = {}
