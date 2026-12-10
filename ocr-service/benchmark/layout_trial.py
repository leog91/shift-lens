"""GPU layout/OCR trials against the same daily-sheet benchmark contract."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import resource
import socket
from statistics import median
from threading import Event, Thread
from time import perf_counter

from PIL import Image

from .dataset import Dataset, IMAGE_TYPES, file_hash, private_path
from .metrics import score_daily_sheet, transcription_errors
from .ollama_table import extract_cell, normalize
from .run import atomic_json, command_output


PADDLE_PROVIDERS = ("paddle-v6", "pp-structure-v3")
TORCH_PROVIDERS = ("granite", "hunyuan", "deepseek", "dots")
PROMPTS = {
    "granite": "Convert this page to docling.",
    "hunyuan": (
        "提取文档图片中正文的所有信息用markdown格式表示，其中页眉、页脚部分忽略，"
        "表格用html格式表达，文档中公式用latex格式表示，按照阅读顺序组织进行解析。"
    ),
    "deepseek": "<image>\n<|grounding|>Convert the document to markdown. ",
    "dots": (
        "Please output the layout information from the PDF image, including each layout element's bbox, "
        "its category, and the corresponding text content within the bbox. Bbox format: [x1, y1, x2, y2]. "
        "Categories: Caption, Footnote, Formula, List-item, Page-footer, Page-header, Picture, Section-header, "
        "Table, Text, Title. Format table text as HTML, formulas as LaTeX, and other text as Markdown. "
        "Use the original text without translation, preserve the reading order, and return a single JSON output."
    ),
}
TOKEN_LIMIT = 4096


class GpuSamples:
    def __init__(self):
        self.stop = Event()
        self.samples = []
        self.worker = Thread(target=self.collect, daemon=True)

    def collect(self):
        while not self.stop.is_set():
            lines = command_output("nvidia-smi", "-i", "0", "--query-gpu=memory.used,utilization.gpu",
                                   "--format=csv,noheader,nounits")
            try:
                self.samples.append(tuple(map(int, lines.split(","))))
            except (AttributeError, ValueError):
                pass
            self.stop.wait(0.25)

    def __enter__(self):
        self.worker.start()
        return self

    def __exit__(self, *_exc):
        self.stop.set()
        self.worker.join()

    def summary(self):
        return {
            "samples": len(self.samples),
            "initialDeviceMiB": self.samples[0][0] if self.samples else None,
            "peakDeviceMiB": max((row[0] for row in self.samples), default=None),
            "peakUtilizationPercent": max((row[1] for row in self.samples), default=None),
        }


def paddle_extractor(provider, work):
    import paddle

    if not paddle.is_compiled_with_cuda() or paddle.device.cuda.device_count() < 1:
        raise RuntimeError("The Paddle CUDA runtime cannot see GPU 0.")
    if provider == "paddle-v6":
        from app.main import daily_sheet
        from app.ocr_config import OcrConfig
        from app.paddle_engine import engine_lock, select_engine
        from app.schemas import ExtractionRequest

        config = OcrConfig(model="pp-ocrv6-medium", device="gpu", preprocessing="original")
        with engine_lock:
            engine = select_engine(config)
            provenance = engine.provenance(config, "original")

        def extract(path, doc, people):
            request = ExtractionRequest(filePath=str(path), mimeType=IMAGE_TYPES[path.suffix.lower()],
                                        expectedDate=str(doc.contextDate) if doc.contextDate else None,
                                        knownEmployees=people, configuration=config)
            payload = daily_sheet(request, work).model_dump(by_alias=True)
            for row in payload["rows"]:
                for field in ("start", "finish"):
                    cell = row[field]
                    if cell is not None and cell["normalisedValue"] is None:
                        canonical = extract_cell(cell["rawValue"], field)
                        if canonical is not None:
                            cell["normalisedValue"] = canonical.normalisedValue
            return {"rows": payload["rows"], "raw": payload["detectedText"],
                    "detectedText": payload["detectedText"], "warnings": payload["qualityWarnings"]}

        return extract, {"runtime": "Paddle static", "precision": "FP32 configured (Paddle default; no TensorRT)",
                         "executionDevice": "gpu:0", **provenance.model_dump()}

    from paddleocr import PPStructureV3
    from app.paddle_engine import runtime_versions

    flags = dict(device="gpu:0", use_doc_orientation_classify=False, use_doc_unwarping=False,
                 use_textline_orientation=False, use_seal_recognition=False, use_formula_recognition=False,
                 use_chart_recognition=False, use_table_recognition=True)
    engine = PPStructureV3(**flags)

    def extract(path, _doc, people):
        raw = next(iter(engine.predict(str(path)))).json["res"]
        html = "\n".join(table["pred_html"] for table in raw.get("table_res_list", []) if table.get("pred_html"))
        rows, warnings = normalize(html, people)
        detected = [{"text": text} for text in raw.get("overall_ocr_res", {}).get("rec_texts", [])]
        return {"rows": rows, "raw": raw, "warnings": warnings, "detectedText": detected or None}

    return extract, {"runtime": "Paddle static", "precision": "FP32 configured (Paddle default; no TensorRT)",
                     "executionDevice": "gpu:0", "pipeline": engine._merged_paddlex_config,
                     "flags": flags, "versions": runtime_versions()}


def torch_extractor(provider, model_path, work):
    import torch
    import transformers

    if not torch.cuda.is_available():
        raise RuntimeError("The PyTorch runtime cannot see GPU 0.")
    torch.manual_seed(42)
    from transformers import AutoModel, AutoModelForCausalLM, AutoProcessor, AutoTokenizer

    params = {"local_files_only": True, "torch_dtype": torch.bfloat16, "attn_implementation": "sdpa"}
    prompt = PROMPTS[provider]
    source = json.loads((model_path / "source.json").read_text())
    if provider == "deepseek":
        params.update(trust_remote_code=True, attn_implementation="flash_attention_2")
        tokenizer = AutoTokenizer.from_pretrained(model_path, trust_remote_code=True, local_files_only=True)
        model = AutoModel.from_pretrained(model_path, **params).eval().to("cuda:0")
    else:
        if provider == "granite":
            model_class = transformers.Idefics3ForConditionalGeneration
        elif provider == "hunyuan":
            model_class = transformers.HunYuanVLForConditionalGeneration
        else:
            model_class = AutoModelForCausalLM
            params.update(trust_remote_code=True, attn_implementation="flash_attention_2")
        processor = AutoProcessor.from_pretrained(model_path, local_files_only=True, trust_remote_code=provider == "dots",
                                                  **({"use_fast": False} if provider == "hunyuan" else {}))
        model = model_class.from_pretrained(model_path, **params).eval().to("cuda:0")
    torch.cuda.synchronize()

    def extract(path, _doc, people):
        if provider == "deepseek":
            with torch.inference_mode():
                raw = model.infer(tokenizer, prompt=prompt, image_file=str(path), output_path=str(work),
                                  base_size=1024, image_size=768, crop_mode=True, eval_mode=True, save_results=False)
            html = raw or ""
            capped = False  # The upstream infer() API does not expose generation-length metadata.
        else:
            with Image.open(path) as source_image:
                image = source_image.convert("RGB")
            content = [{"type": "image", "image": image}, {"type": "text", "text": prompt}]
            messages = [{"role": "user", "content": content}]
            if provider == "hunyuan":
                inputs = processor.apply_chat_template(messages, add_generation_prompt=True, tokenize=True,
                                                      return_dict=True, return_tensors="pt").to("cuda:0")
            else:
                text = processor.apply_chat_template(messages, add_generation_prompt=True, tokenize=False)
                inputs = processor(text=[text], images=[image], return_tensors="pt").to("cuda:0")
            with torch.inference_mode():
                tokens = model.generate(**inputs, max_new_tokens=TOKEN_LIMIT, do_sample=False)
            output = tokens[:, inputs.input_ids.shape[1]:]
            capped = output.shape[1] >= TOKEN_LIMIT
            raw = processor.batch_decode(output, skip_special_tokens=provider != "granite")[0]
            html = raw
            if provider == "granite":
                from docling_core.types.doc import DoclingDocument
                from docling_core.types.doc.document import DocTagsDocument

                tags = DocTagsDocument.from_doctags_and_image_pairs([raw], [image])
                html = DoclingDocument.load_from_doctags(tags, document_name="Benchmark sheet").export_to_html()
            if provider == "dots":
                try:
                    blocks = json.loads(raw)
                    if isinstance(blocks, dict):
                        blocks = list(blocks.values()) if not isinstance(blocks.get("layout"), list) else blocks["layout"]
                    html = "\n".join(block.get("text", "") for block in blocks
                                     if isinstance(block, dict) and block.get("category") == "Table")
                except (TypeError, ValueError):
                    pass  # The normalizer may still recover a complete explicit HTML table.
        torch.cuda.synchronize()
        rows, warnings = normalize(html, people) if not capped else ([], ["Output reached the generation limit."])
        return {"rows": rows, "raw": raw, "warnings": warnings, "detectedText": None,
                "torchPeakAllocatedMiB": torch.cuda.max_memory_allocated() / 1024**2}

    return extract, {"runtime": "Transformers / PyTorch CUDA", "precision": "BF16", "executionDevice": "gpu:0",
                     "attention": params["attn_implementation"], "prompt": prompt, "maxNewTokens": TOKEN_LIMIT,
                     "versions": {"torch": torch.__version__, "transformers": transformers.__version__},
                     "weightBytes": sum(p.stat().st_size for p in model_path.glob("*.safetensors")), **source}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", required=True, choices=[*PADDLE_PROVIDERS, *TORCH_PROVIDERS])
    parser.add_argument("--weights", type=Path, help="Local pinned snapshot directory for a Torch provider")
    parser.add_argument("--dataset", required=True, type=Path, action="append")
    parser.add_argument("--output", required=True, help="Run name under reports/ocr-benchmarks")
    args = parser.parse_args()
    if args.provider in TORCH_PROVIDERS and not args.weights:
        parser.error("--weights is required for Torch trials")
    if args.provider in TORCH_PROVIDERS and any(name != "lo" for _, name in socket.if_nameindex()):
        parser.error("Use unshare -Urn to give Torch benchmark inference an offline network namespace.")

    output = private_path(args.output)
    output.mkdir(mode=0o700, parents=True)
    work = output / "work"
    work.mkdir()
    manifest = {"provider": args.provider, "timestamp": datetime.now(timezone.utc).isoformat(),
                "git": command_output("git", "rev-parse", "HEAD"), "codeSha256": file_hash(Path(__file__)),
                "hardware": command_output("nvidia-smi", "-i", "0", "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader"),
                "datasets": []}
    atomic_json(output / "run.json", manifest)
    with GpuSamples() as resources:
        started = perf_counter()
        try:
            extract, provenance = (paddle_extractor(args.provider, work) if args.provider in PADDLE_PROVIDERS
                                   else torch_extractor(args.provider, args.weights, work))
        except Exception as exc:
            atomic_json(output / "summary.json", {**manifest, "initializationSeconds": perf_counter() - started,
                        "initializationError": str(exc), "gpuDeviceWide": resources.summary()})
            raise
        manifest["initializationSeconds"] = perf_counter() - started
        manifest["provenance"] = provenance
        for dataset_path in args.dataset:
            dataset_path = dataset_path.resolve()
            dataset = Dataset.model_validate_json(dataset_path.read_text())
            directory = output / dataset.id
            directory.mkdir()
            samples = []
            files = {}
            for index, doc in enumerate(dataset.documents):
                image = (dataset_path.parent / doc.image).resolve()
                if dataset_path.parent not in image.parents or image.suffix.lower() not in IMAGE_TYPES or doc.documentType != "daily_sheet":
                    raise ValueError("Expected daily-sheet images inside the snapshot.")
                digest = files[doc.id] = file_hash(image)
                if doc.sha256 and digest != doc.sha256:
                    raise ValueError("Source image failed checksum verification.")
                with Image.open(image) as source:
                    width, height = source.size
                if "firstInferenceSeconds" not in manifest:
                    started = perf_counter()
                    try:
                        extract(image, doc, dataset.knownEmployees)
                    except Exception as exc:
                        manifest["firstInferenceError"] = str(exc)
                    manifest["firstInferenceSeconds"] = perf_counter() - started
                sample = {"documentId": doc.id, "width": width, "height": height}
                started = perf_counter()
                try:
                    result = extract(image, doc, dataset.knownEmployees)
                    sample["seconds"] = perf_counter() - started
                    result["qualityWarnings"] = result.pop("warnings")
                    sample["response"] = result
                    sample["accuracy"] = {
                        "structured": score_daily_sheet(doc.expectedRows, result["rows"]) if doc.expectedRows is not None else None,
                        "transcription": transcription_errors(doc.transcript, result.get("detectedText")),
                    }
                except Exception as exc:
                    sample.update(error=str(exc), seconds=perf_counter() - started)
                    if doc.expectedRows is not None:
                        sample["accuracy"] = {"structured": score_daily_sheet(doc.expectedRows, [])}
                sample["processPeakRssKiB"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
                atomic_json(directory / f"warm-{index:04}-0000.json", sample)
                samples.append(sample)
            successful = [item["seconds"] for item in samples if "response" in item]
            manifest["datasets"].append({
                "id": dataset.id, "version": dataset.version, "sha256": file_hash(dataset_path), "files": files,
                "samples": len(samples), "failures": len(samples) - len(successful),
                "medianWarmSeconds": median(successful) if successful else None,
                "totalWarmSeconds": sum(successful), "firstPageSeconds": samples[0]["seconds"] if samples else None,
                "peakRssKiB": max((item["processPeakRssKiB"] for item in samples), default=None),
            })
    manifest["gpuDeviceWide"] = resources.summary()
    atomic_json(output / "summary.json", manifest)
    print(output / "summary.json")


if __name__ == "__main__":
    main()
