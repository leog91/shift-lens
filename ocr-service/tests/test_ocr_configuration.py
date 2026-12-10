import sys
from types import SimpleNamespace

from fastapi.testclient import TestClient
from PIL import Image
import pytest

from app.main import app
from app.ocr_config import OcrConfig
from app.paddle_engine import OcrUnavailable, PaddleEngine, resolve_device
from app.pdf_batch import configured_cache_id


def test_legacy_and_explicit_models(monkeypatch):
    models = []
    monkeypatch.setitem(sys.modules, "paddleocr", SimpleNamespace(PaddleOCR=lambda **args: models.append(args) or object()))
    assert PaddleEngine(OcrConfig(device="cpu")).available()
    assert PaddleEngine(OcrConfig(model="pp-ocrv6-medium", device="cpu")).available()
    assert models[0]["lang"] == "en"
    assert models[0]["device"] == "cpu"
    assert models[0]["enable_mkldnn"] is False
    assert models[1]["text_detection_model_name"] == "PP-OCRv6_medium_det"
    assert models[1]["text_recognition_model_name"] == "PP-OCRv6_medium_rec"
    assert "lang" not in models[1]


def test_auto_and_explicit_gpu(monkeypatch):
    cuda = SimpleNamespace(device_count=lambda: 0)
    monkeypatch.setitem(sys.modules, "paddle", SimpleNamespace(is_compiled_with_cuda=lambda: True, device=SimpleNamespace(cuda=cuda)))
    assert resolve_device("auto") == "cpu"
    with pytest.raises(OcrUnavailable, match="CUDA"):
        resolve_device("gpu")
    cuda.device_count = lambda: 1
    assert resolve_device("auto") == resolve_device("gpu") == "gpu:0"


def test_endpoint_config_and_provenance(tmp_path, monkeypatch):
    image = tmp_path / "synthetic.png"
    Image.new("RGB", (200, 300), "white").save(image)
    monkeypatch.chdir(tmp_path)

    class FakePaddle:
        _merged_paddlex_config = {"SubModules": {"TextRecognition": {"model_name": "example"}}}

        def __init__(self, **args):
            assert args["device"] == "cpu"

        def predict(self, path):
            assert path == str(image)
            return [{"rec_texts": ["Name"], "rec_scores": [0.8], "rec_boxes": [[10, 20, 40, 30]]}]

    monkeypatch.setitem(sys.modules, "paddleocr", SimpleNamespace(PaddleOCR=FakePaddle))
    monkeypatch.setattr("app.paddle_engine.engine", PaddleEngine())
    request = {"filePath": str(image), "mimeType": "image/png", "configuration": {"device": "cpu", "preprocessing": "original"}}
    client = TestClient(app)
    result = client.post("/extract/daily-sheet", json=request)
    assert result.status_code == 200
    result = result.json()
    assert result["provenance"]["executionDevice"] == "cpu"
    assert result["provenance"]["effectivePreprocessing"] == "original"
    assert result["provenance"]["recognitionModel"] == "example"
    assert result["detectedText"][0]["boundingBox"]["height"] == 10
    assert not (tmp_path / "extracted").exists()
    request["configuration"]["model"] = "unknown"
    assert client.post("/extract/daily-sheet", json=request).status_code == 422


def test_missing_dependency_reports_unavailable(monkeypatch):
    monkeypatch.setitem(sys.modules, "paddleocr", None)
    monkeypatch.setattr("app.paddle_engine.engine", PaddleEngine())
    assert TestClient(app).post("/capabilities/test", json={"device": "cpu"}).status_code == 503


def test_pdf_checkpoint_namespaces_distinguish_models_devices_and_inputs():
    def key(config=OcrConfig(), employees=None, device="cpu", artifacts=None):
        return configured_cache_id(config, 2026, {"pages": []}, employees or [], {"paddle": "test"}, device, artifacts or {})

    assert len({key(), key(OcrConfig(model="pp-ocrv6-medium")), key(device="gpu:0"),
                key(employees=[{"id": "test"}]), key(artifacts={"test": "test"})}) == 5
