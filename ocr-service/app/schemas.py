from pydantic import BaseModel, Field
from typing import Literal

from .ocr_config import OcrConfig, OcrProvenance

class BoundingBox(BaseModel):
    x: float
    y: float
    width: float
    height: float


class TextDetection(BaseModel):
    text: str
    confidence: float | None = Field(default=None, ge=0, le=1)
    boundingBox: BoundingBox | None = None


class ExtractedValue(BaseModel):
    rawValue: str | None
    normalisedValue: str | None = None
    minutes: int | None = None
    confidence: float | None = Field(default=None, ge=0, le=1)
    boundingBox: BoundingBox | None = None
    alternativeInterpretations: list[str] = []


class DailyRow(BaseModel):
    rowIndex: int
    date: str | None = None
    assignmentType: Literal["standby", "office", "stock"] | None = None
    rawEmployeeName: str | None
    rawRosterCell: str | None = None
    matchedEmployeeId: str | None = None
    matchedEmployeeName: str | None = None
    employeeMatchConfidence: float | None = None
    employeeBoundingBox: BoundingBox | None = None
    start: ExtractedValue | None
    finish: ExtractedValue | None
    break_: ExtractedValue | None = Field(default=None, alias="break")
    reviewRequired: bool
    reviewReasons: list[str]


class ExtractionRequest(BaseModel):
    filePath: str
    mimeType: str
    expectedDate: str | None = None
    knownEmployees: list[dict] = []
    expectedColumnNames: list[str] = []
    rosterContext: dict | None = None
    configuration: OcrConfig = OcrConfig()


class ExtractionMetadata(BaseModel):
    provenance: OcrProvenance | None = None
    timings: dict[str, float] | None = None


class DailySheetResponse(ExtractionMetadata):
    documentType: Literal["daily_sheet"] = "daily_sheet"
    date: str | None = None
    providerName: str = "paddle-ocr"
    imageWidth: int | None = None
    imageHeight: int | None = None
    processedImagePath: str | None = None
    qualityWarnings: list[str]
    detectedText: list[TextDetection]
    rows: list[DailyRow]
    unresolvedFields: list[str]


class RosterResponse(ExtractionMetadata):
    documentType: Literal["roster"] = "roster"
    providerName: str = "paddle-ocr"
    qualityWarnings: list[str]
    rows: list[DailyRow]


class PayslipResponse(ExtractionMetadata):
    documentType: Literal["payslip"] = "payslip"
    providerName: str = "paddle-ocr"
    employeeName: str | None = None
    ordinaryPaidHours: ExtractedValue | None = None
    sundayPaidHours: ExtractedValue | None = None
    otherPaidHours: ExtractedValue | None = None
    totalPaidHours: ExtractedValue | None = None
    rawLabels: list[str]
    reviewRequired: bool
    reviewReasons: list[str]


class PreprocessResponse(BaseModel):
    width: int
    height: int
    rotated: bool
    pageDetected: bool
    qualityWarnings: list[str]
