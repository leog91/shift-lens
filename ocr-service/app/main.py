from pathlib import Path
from time import perf_counter

from fastapi import FastAPI, HTTPException

from .ocr_config import OcrConfig
from .paddle_engine import OcrUnavailable, engine_lock, select_engine
from .payslip_parser import parse_payslip
from .preprocessing import preprocess_image, save_processed_preview
from .schemas import DailySheetResponse, ExtractionRequest, PayslipResponse, PreprocessResponse, RosterResponse
from .settings import settings
from .table_parser import parse_daily_rows, parse_roster_rows

app = FastAPI(title="ShiftLens OCR Service")


@app.get("/health")
def health():
    with engine_lock:
        return {"service": settings.service_name, "ok": True, "ocrEngineAvailable": select_engine(OcrConfig()).available()}


@app.post("/capabilities/test")
def test_configuration(configuration: OcrConfig):
    with engine_lock:
        engine = select_engine(configuration)
        try:
            return engine.provenance(configuration, configuration.preprocessing)
        except OcrUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/preprocess", response_model=PreprocessResponse)
def preprocess(request: ExtractionRequest):
    try:
        _image, metadata = preprocess_image(request.filePath)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Image could not be decoded") from exc
    return metadata


def read_document(request, default_preprocessing, preview_directory):
    preprocessing = request.configuration.effective_preprocessing(default_preprocessing)
    started = perf_counter()
    try:
        image, metadata = preprocess_image(request.filePath)
        processed_path = (save_processed_preview(image, request.filePath, preview_directory)
                          if preprocessing == "enhanced" else None)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Image could not be decoded") from exc
    timings = {"preprocessing": perf_counter() - started}
    with engine_lock:
        engine = select_engine(request.configuration)
        started = perf_counter()
        try:
            provenance = engine.provenance(request.configuration, preprocessing)
        except OcrUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        timings["initializationAndMetadata"] = perf_counter() - started
        started = perf_counter()
        detections = engine.recognise(processed_path or request.filePath)
        timings["recognition"] = perf_counter() - started
    return detections, metadata, processed_path, provenance, timings


def daily_sheet(request: ExtractionRequest, preview_directory: Path):
    detections, metadata, processed_path, provenance, timings = read_document(request, "enhanced", preview_directory)
    started = perf_counter()
    rows = parse_daily_rows(detections, request.knownEmployees)
    unresolved = [reason for row in rows for reason in row.reviewReasons]
    if not rows:
        unresolved.append("No table rows detected; manual review required.")
    timings["parsing"] = perf_counter() - started
    return DailySheetResponse(imageWidth=metadata["width"], imageHeight=metadata["height"], date=request.expectedDate, processedImagePath=processed_path, qualityWarnings=metadata["qualityWarnings"], detectedText=detections, rows=rows, unresolvedFields=unresolved, provenance=provenance, timings=timings)


def roster(request: ExtractionRequest, preview_directory: Path):
    # Roster colour bands can lose printed text after grayscale enhancement.
    # Paddle's own image handling retains those cells better than our preview.
    detections, metadata, _, provenance, timings = read_document(request, "original", preview_directory)
    started = perf_counter()
    context = request.rosterContext or {}
    rows = parse_roster_rows(detections, request.knownEmployees, context.get("weekStarting", request.expectedDate or ""), context.get("closeTimes", {}))
    warnings = list(metadata["qualityWarnings"])
    if not rows:
        warnings.append("No usable roster rows detected. Check weekday headers, employee labels and grid alignment; no hours were inferred.")
    for row in rows:
        if row.assignmentType is None and (row.start is None or row.finish is None or row.start.normalisedValue is None or row.finish.normalisedValue is None):
            warnings.append(f"Roster OCR: incomplete cell for {row.rawEmployeeName} on {row.date}: {row.rawRosterCell!r}. Transcribe manually; no duration inferred.")
    unmatched = sorted({row.rawEmployeeName for row in rows if row.rawEmployeeName and not row.matchedEmployeeId})
    for name in unmatched:
        warnings.append(f"Roster OCR: unmatched printed employee {name!r}. Resolve the identity before importing their planned hours; raw name remains on the source image.")
    timings["parsing"] = perf_counter() - started
    return RosterResponse(qualityWarnings=warnings, rows=rows, provenance=provenance, timings=timings)


def payslip(request: ExtractionRequest, preview_directory: Path):
    detections, _, _, provenance, timings = read_document(request, "enhanced", preview_directory)
    started = perf_counter()
    result = parse_payslip(detections)
    timings["parsing"] = perf_counter() - started
    return result.model_copy(update={"provenance": provenance, "timings": timings})


@app.post("/extract/daily-sheet", response_model=DailySheetResponse)
def extract_daily_sheet(request: ExtractionRequest):
    return daily_sheet(request, Path("extracted"))


@app.post("/extract/roster", response_model=RosterResponse)
def extract_roster(request: ExtractionRequest):
    return roster(request, Path("extracted"))


@app.post("/extract/payslip", response_model=PayslipResponse)
def extract_payslip(request: ExtractionRequest):
    return payslip(request, Path("extracted"))
