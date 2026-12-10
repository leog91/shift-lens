from typing import Any
from importlib.metadata import PackageNotFoundError, version
from hashlib import file_digest
import os
from pathlib import Path
from threading import RLock

from .ocr_config import MODEL_PAIRS, OcrConfig, OcrProvenance
from .schemas import BoundingBox, TextDetection


class OcrUnavailable(RuntimeError):
    pass


def runtime_versions():
    versions = {}
    for package in ("paddleocr", "paddlex", "paddlepaddle", "paddlepaddle-gpu",
                    "numpy", "opencv-python-headless", "opencv-contrib-python", "pillow", "pypdfium2",
                    "nvidia-cuda-runtime-cu12", "nvidia-cublas-cu12", "nvidia-cudnn-cu12"):
        try:
            versions[package] = version(package)
        except PackageNotFoundError:
            pass
    return versions


def cached_model_artifacts(model_names):
    root = Path(os.environ.get("PADDLE_PDX_CACHE_HOME", str(Path.home() / ".paddlex"))) / "official_models"
    artifacts = {}
    for model in sorted({name for name in model_names if name}):
        for path in sorted((root / model).glob("inference.*")):
            if path.is_file():
                with path.open("rb") as stream:
                    artifacts[f"{model}/{path.name}"] = {"bytes": path.stat().st_size, "sha256": file_digest(stream, "sha256").hexdigest()}
    return artifacts


def resolve_device(requested):
    if requested == "cpu":
        return "cpu"
    import paddle

    try:
        gpu_available = paddle.is_compiled_with_cuda() and paddle.device.cuda.device_count() > 0
    except RuntimeError:
        gpu_available = False
    if gpu_available:
        return "gpu:0"
    if requested == "gpu":
        raise OcrUnavailable("Paddle cannot see a CUDA device. Use a CUDA-enabled Paddle wheel and check the WSL2 driver.")
    return "cpu"


class PaddleEngine:
    def __init__(self, config: OcrConfig = OcrConfig()) -> None:
        self.config = config
        self.device = None
        self.cpu_threads = None
        self._engine = None
        self._artifacts = None
        self._initialisation_error: str | None = None

    def _get_engine(self):
        if self._engine is not None:
            return self._engine
        if self._initialisation_error is not None:
            return None
        try:
            from paddleocr import PaddleOCR

            self.device = resolve_device(self.config.device)
            self.cpu_threads = max(1, int(os.environ.get("SHIFT_LENS_OCR_THREADS", "2")))
            pair = MODEL_PAIRS.get(self.config.model)
            model_arguments = ({"text_detection_model_name": pair[0], "text_recognition_model_name": pair[1]}
                               if pair else {"lang": "en"})
            # Paddle's default oneDNN backend fails on some CPU/Python combinations.
            self._engine = PaddleOCR(
                **model_arguments,
                device=self.device,
                use_doc_orientation_classify=False,
                use_doc_unwarping=False,
                use_textline_orientation=False,
                enable_mkldnn=False,
                cpu_threads=self.cpu_threads,
            )
        except Exception as exc:
            self._initialisation_error = str(exc)
        return self._engine

    def available(self) -> bool:
        return self._get_engine() is not None

    def require_available(self):
        if not self.available():
            raise OcrUnavailable(self._initialisation_error or "PaddleOCR could not be initialized.")

    def provenance(self, config: OcrConfig, preprocessing: str):
        self.require_available()
        modules = getattr(self._engine, "_merged_paddlex_config", {}).get("SubModules", {})
        detection = modules.get("TextDetection", {}).get("model_name")
        recognition = modules.get("TextRecognition", {}).get("model_name")
        if self._artifacts is None:
            self._artifacts = cached_model_artifacts((detection, recognition))
        return OcrProvenance(
            configuration=config, runtime="paddle-static", method="coordinate-table",
            executionDevice=self.device, effectivePreprocessing=preprocessing,
            detectionModel=detection, recognitionModel=recognition, modelArtifacts=self._artifacts,
            versions=runtime_versions(), cpuThreads=self.cpu_threads,
        )

    def recognise(self, image_path: str) -> list[TextDetection]:
        engine = self._get_engine()
        if engine is None:
            return []

        detections: list[TextDetection] = []
        for result in engine.predict(image_path):
            payload: dict[str, Any] = dict(result)
            texts = payload.get("rec_texts", [])
            scores = payload.get("rec_scores", [])
            boxes = payload.get("rec_boxes", [])
            for text, score, box in zip(texts, scores, boxes):
                if not isinstance(text, str) or not text.strip() or len(box) != 4:
                    continue
                x1, y1, x2, y2 = [float(value) for value in box]
                detections.append(
                    TextDetection(
                        text=text,
                        confidence=float(score),
                        boundingBox=BoundingBox(x=x1, y=y1, width=x2 - x1, height=y2 - y1),
                    )
                )
        return detections

    def close(self):
        if self._engine is not None:
            try:
                close = getattr(self._engine, "close", None)
                if close:
                    close()
            finally:
                self._engine = None


engine_lock = RLock()
engine = PaddleEngine()


def select_engine(config: OcrConfig):
    # Call under engine_lock. Preprocessing does not require another predictor.
    global engine
    if (engine.config.model, engine.config.device) != (config.model, config.device):
        try:
            engine.close()
        finally:
            engine = PaddleEngine(config)
    return engine
