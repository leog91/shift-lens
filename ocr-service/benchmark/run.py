"""Benchmark local extraction against a versioned image dataset."""
import argparse
from datetime import datetime, timezone
import fcntl
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import platform
import resource
from statistics import median
import subprocess
import sys
from time import perf_counter

from .dataset import Dataset, IMAGE_TYPES, ROOT, file_hash, private_path
from .metrics import score_daily_sheet, transcription_errors
from app.ocr_config import MODEL_PAIRS, OcrConfig


def atomic_json(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding="utf-8")
    temp.replace(path)


def command_output(*command):
    try:
        return subprocess.check_output(command, cwd=ROOT, text=True, stderr=subprocess.DEVNULL, timeout=10).strip()
    except (OSError, subprocess.SubprocessError):
        return None


def load_documents(args):
    dataset = Dataset.model_validate_json(args.dataset.read_text(encoding="utf-8"))
    root = args.dataset.resolve().parent
    files = []
    for doc in dataset.documents:
        if ((args.subset and doc.subset != args.subset) or (args.tag and not set(args.tag).issubset(doc.tags))
                or (args.document_type and doc.documentType != args.document_type)):
            continue
        image = (root / doc.image).resolve()
        if root not in image.parents or image.suffix.lower() not in IMAGE_TYPES:
            raise ValueError(f"{doc.id}: expected a supported image in the dataset directory.")
        fingerprint = file_hash(image)
        if doc.sha256 and doc.sha256 != fingerprint:
            raise ValueError(f"{doc.id}: source image checksum was changed.")
        files.append((doc, image, fingerprint))
    if not files:
        raise ValueError("No matching documents.")
    return dataset, files


def measure(document, image, dataset, configuration, previews):
    from fastapi import HTTPException
    from PIL import Image
    from app.main import daily_sheet, payslip, roster
    from app.schemas import ExtractionRequest

    extract = {"daily_sheet": daily_sheet, "roster": roster, "payslip": payslip}
    request = ExtractionRequest(filePath=str(image), mimeType=IMAGE_TYPES[image.suffix.lower()],
                                expectedDate=document.contextDate.isoformat() if document.contextDate else None,
                                knownEmployees=dataset.knownEmployees, configuration=configuration)
    width = height = None
    started = perf_counter()
    try:
        with Image.open(image) as source:
            width, height = source.size
        response = extract[document.documentType](request, previews).model_dump(by_alias=True)
        seconds = perf_counter() - started
        actual_device = response["provenance"]["executionDevice"].split(":")[0]
        if configuration.device != "auto" and actual_device != configuration.device:
            raise RuntimeError(f"Requested {configuration.device}, but extraction reported {actual_device}.")
        accuracy = {}
        if document.expectedRows is not None:
            accuracy["structured"] = score_daily_sheet(document.expectedRows, response["rows"])
        if document.transcript:
            accuracy["transcription"] = transcription_errors(document.transcript, response.get("detectedText"))
        result = {"seconds": seconds, "response": response, "accuracy": accuracy}
    except (HTTPException, RuntimeError, ValueError, OSError) as exc:
        result = {"seconds": perf_counter() - started, "error": str(exc)}
    return {"documentId": document.id, "documentType": document.documentType, "pages": 1,
            "width": width, "height": height, "processPeakRssKiB": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
            **result}


def run_worker(args, run, args_config):
    dataset, files = load_documents(args)
    metadata = json.loads((run / "run.json").read_text())
    if (metadata["dataset"]["sha256"] != file_hash(args.dataset)
            or metadata["files"] != {doc.id: digest for doc, _, digest in files}):
        raise ValueError("Dataset changed after the run was started.")
    output = run / args_config.model
    output.mkdir(exist_ok=True)
    # A resumed process starts with an empty model regardless of previous checkpoints.
    # Record that restart separately from the original cold observation.
    cold_index = 0
    while (output / f"cold-{cold_index}.json").exists():
        cold_index += 1
    todo = [(doc, image, output / f"warm-{index:04}-{rep:04}.json")
            for rep in range(args.repetitions) for index, (doc, image, _) in enumerate(files)]
    todo = [(doc, image, path) for doc, image, path in todo if not path.exists()]
    if not todo:
        return
    doc, image, _ = todo[0]
    cold = measure(doc, image, dataset, args_config, output / "previews")
    atomic_json(output / f"cold-{cold_index}.json", cold)
    for index in range(args.warmups):
        doc, image, _ = files[index % len(files)]
        measure(doc, image, dataset, args_config, output / "previews")
    for doc, image, path in todo:
        atomic_json(path, measure(doc, image, dataset, args_config, output / "previews"))


def summarize(output):
    samples = [json.loads(path.read_text()) for path in sorted(output.glob("warm-*.json"))]
    cold = [json.loads(path.read_text()) for path in sorted(output.glob("cold-*.json"))]
    successful = [item for item in samples if "response" in item]
    times = sorted(item["seconds"] for item in successful)
    stages = ("preprocessing", "recognition", "parsing")
    # Latency repeats do not add independent accuracy observations.
    first_by_document = {}
    for item in successful:
        first_by_document.setdefault(item["documentId"], item)
    accuracy = [item["accuracy"] for item in first_by_document.values()]
    structured = [item["structured"] for item in accuracy if "structured" in item]
    transcribed = [item["transcription"] for item in accuracy if item.get("transcription")]
    impact_rows = [entry for item in structured for entry in item["workMinuteInputs"]]
    impact = None
    if impact_rows:
        try:
            impact = json.loads(subprocess.check_output(
                ["bun", "run", "scripts/ocr-benchmark-impact.ts"], cwd=ROOT, text=True,
                input=json.dumps(impact_rows), timeout=15,
            ))
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            impact = {"unavailable": str(exc)}
    counts = {key: sum(item["counts"][key] for item in structured) for key in structured[0]["counts"]} if structured else {}
    fields = {name: {metric: sum(item["fields"][name][metric] for item in structured) for metric in stats}
              for name, stats in structured[0]["fields"].items()} if structured else {}
    tp, missing, unexpected = (counts.get(key, 0) for key in ("matched", "missing", "unexpected"))
    def ratio(a, b):
        return a / b if b else None
    return {
        "samples": len(samples), "failures": len(samples) - len(successful),
        "failureRate": ratio(len(samples) - len(successful), len(samples)),
        "coldSeconds": [item["seconds"] for item in cold if "response" in item],
        "coldErrors": [item["error"] for item in cold if "error" in item],
        "coldInitializationSeconds": [item["response"]["timings"]["initializationAndMetadata"] for item in cold if "response" in item],
        "warmStageMediansSeconds": {stage: median(item["response"]["timings"][stage] for item in successful)
                                    for stage in stages} if successful else {},
        "medianWarmSeconds": median(times) if times else None,
        "p95WarmSeconds": times[math.ceil(0.95 * len(times)) - 1] if len(times) >= 20 else None,
        "pagesPerMinute": ratio(60 * len(times), sum(times)),
        "peakRssKiB": max((item["processPeakRssKiB"] for item in [*samples, *cold]), default=None),
        "provenance": successful[0]["response"]["provenance"] if successful else None,
        "modelBytes": sum(artifact["bytes"] for artifact in successful[0]["response"]["provenance"]["modelArtifacts"].values()) if successful else None,
        "structuredDocuments": len(structured), "completeDocuments": sum(item["complete"] for item in structured),
        "rowPrecision": ratio(tp, tp + unexpected), "rowRecall": ratio(tp, tp + missing),
        "rowF1": ratio(2 * tp, 2 * tp + missing + unexpected),
        "counts": counts, "fields": fields,
        "workMinutes": impact,
        "CER": ratio(sum(item["characterEdits"] for item in transcribed), sum(item["characters"] for item in transcribed)),
        "WER": ratio(sum(item["wordEdits"] for item in transcribed), sum(item["words"] for item in transcribed)),
        "sampleErrors": [item["error"] for item in samples if "error" in item][:5],
        "examplePaths": ["%s/%s" % (output.name, path.name) for path, item in zip(sorted(output.glob("warm-*.json")), samples)
                         if item.get("accuracy", {}).get("structured", {}).get("examples")][:3],
    }


def write_report(run, metadata):
    configurations = {item["model"]: summarize(run / item["model"]) for item in metadata["configuration"]}
    atomic_json(run / "summary.json", {**metadata, "results": configurations})
    def display(value):
        return "—" if value is None else f"{value:.3f}" if isinstance(value, float) else str(value)
    lines = ["# OCR benchmark", "", f"Run: `{metadata['runId']}` · {metadata['timestamp']}", "",
             "## Executive summary and methodology", "",
             f"Dataset: `{metadata['dataset']['id']}` version `{metadata['dataset']['version']}`; "
             f"{len(metadata['files'])} selected pages, {metadata['repetitions']} warm repetitions, "
             f"{metadata['warmups']} warm-up calls. Runs share the application extraction code.", "",
             "## Environment", "", f"- Git: `{metadata['git']}`", f"- Python: `{metadata['python']}`",
             f"- Platform: `{metadata['platform']}`", f"- CPU: `{metadata['cpu']}`", f"- NVIDIA: `{metadata['gpu']}`", "",
             "## Accuracy, latency and resource consumption", "",
             "| Model | Device | Reviewed pages | Fully correct | Row F1 | CER | WER | Warm median (s) | P95 (s) | Pages/min | Peak RSS (MiB) | Failures |",
             "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for model, result in configurations.items():
        values = [model, (result["provenance"] or {}).get("executionDevice"), result["structuredDocuments"],
                  result["completeDocuments"], result["rowF1"], result["CER"], result["WER"], result["medianWarmSeconds"],
                  result["p95WarmSeconds"], result["pagesPerMinute"], result["peakRssKiB"] / 1024 if result["peakRssKiB"] else None,
                  f"{result['failures']}/{result['samples']}"]
        lines.append("| " + " | ".join(map(display, values)) + " |")
    lines.extend(["", "## Failures and examples", ""])
    for model, result in configurations.items():
        lines.append(f"- `{model}`: cold seconds {result['coldSeconds']}; "
                     f"errors: {result['coldErrors'][:1] or result['sampleErrors'][:1] or 'none'}; "
                     f"structural examples: {', '.join(result['examplePaths']) or 'none recorded'}.")
    lines.extend(["", "## Limitations and verdict", "",
                  "Cold starts are fresh Python model processes, not cold filesystem caches. Download models first. "
                  "RSS is peak process RAM on Linux; VRAM is not sampled here. P95 requires 20 successful warm samples. "
                  "Accuracy uses the first successful warm result per image and omits unreviewed fields/pages. "
                  "See `summary.json` for counts, field errors and runtime provenance.", "",
                  "No default is promoted. Handwriting, table reliability, GPU speedup and cloud replacement require "
                  "representative source-reviewed samples and comparable configurations.", ""])
    (run / "report.md").write_text("\n".join(lines), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", required=True, type=Path)
    parser.add_argument("--output", required=True, help="Run name under reports/ocr-benchmarks")
    parser.add_argument("--model", choices=["legacy", *MODEL_PAIRS], action="append")
    parser.add_argument("--device", choices=["auto", "cpu", "gpu"], default="auto")
    parser.add_argument("--preprocessing", choices=["document-default", "original", "enhanced"], default="document-default")
    parser.add_argument("--subset", choices=["review", "tune", "evaluation"])
    parser.add_argument("--tag", action="append", default=[])
    parser.add_argument("--document-type", choices=["daily_sheet", "roster", "payslip"])
    parser.add_argument("--repetitions", type=int, default=3)
    parser.add_argument("--warmups", type=int, default=1)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.repetitions < 1 or args.warmups < 0:
        parser.error("Use positive repetitions and nonnegative warm-ups.")
    run = private_path(args.output)
    models = list(dict.fromkeys(args.model or ["legacy"]))
    configs = [OcrConfig(model=model, device=args.device, preprocessing=args.preprocessing) for model in models]
    os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
    if args.worker:
        run_worker(args, run, configs[0])
        return
    dataset, files = load_documents(args)
    if run == args.dataset.resolve().parent or run in args.dataset.resolve().parents:
        parser.error("Use an output directory separate from the dataset.")
    from app.paddle_engine import cached_model_artifacts, runtime_versions
    cpu_info = Path("/proc/cpuinfo").read_text().splitlines() if Path("/proc/cpuinfo").exists() else []
    identity = {
        "git": command_output("git", "rev-parse", "HEAD"),
        "code": {str(path.relative_to(ROOT)): file_hash(path) for directory in ("app", "benchmark")
                 for path in sorted((ROOT / "ocr-service" / directory).glob("*.py"))},
        "workMinutesCode": {str(path.relative_to(ROOT)): file_hash(path) for path in
                            (ROOT / "scripts/ocr-benchmark-impact.ts", ROOT / "src/domain/reconciliation/time.ts")},
        "dataset": {"id": dataset.id, "version": dataset.version, "sha256": file_hash(args.dataset)},
        "files": {doc.id: fingerprint for doc, _, fingerprint in files},
        "configuration": [config.model_dump() for config in configs],
        "subset": args.subset, "tags": args.tag, "documentType": args.document_type,
        "repetitions": args.repetitions, "warmups": args.warmups,
        "platform": platform.platform(), "python": platform.python_version(), "versions": runtime_versions(),
        "cpu": next((line.split(":", 1)[1].strip() for line in cpu_info if line.startswith("model name")), None),
        "gpu": command_output("nvidia-smi", "--query-gpu=name,driver_version,memory.total,compute_cap", "--format=csv,noheader"),
        "cpuThreads": os.environ.get("SHIFT_LENS_OCR_THREADS", "2"),
        "cudaVisibleDevices": os.environ.get("CUDA_VISIBLE_DEVICES"),
        "cachedModels": cached_model_artifacts(name for pair in MODEL_PAIRS.values() for name in pair),
    }
    fingerprint = sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    run.mkdir(mode=0o700, parents=True, exist_ok=args.resume)
    with (run / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        metadata_path = run / "run.json"
        if args.resume and metadata_path.exists():
            metadata = json.loads(metadata_path.read_text())
            if metadata["fingerprint"] != fingerprint:
                parser.error("Run configuration, dataset, code or environment changed; use a new output directory.")
        elif args.resume and any(path.name != ".lock" for path in run.iterdir()):
            parser.error("No run metadata found; use a new output directory.")
        else:
            metadata = {**identity, "fingerprint": fingerprint, "runId": args.output,
                        "invocation": [sys.executable, "-m", "benchmark.run", *sys.argv[1:]],
                        "timestamp": datetime.now(timezone.utc).isoformat()}
            atomic_json(metadata_path, metadata)
        for config in configs:
            command = [sys.executable, "-m", "benchmark.run", "--worker", "--dataset", str(args.dataset),
                       "--output", args.output, "--model", config.model, "--device", config.device,
                       "--preprocessing", config.preprocessing, "--repetitions", str(args.repetitions), "--warmups", str(args.warmups)]
            for name in ("subset", "document_type"):
                if getattr(args, name):
                    command.extend(["--" + name.replace("_", "-"), getattr(args, name)])
            for tag in args.tag:
                command.extend(["--tag", tag])
            subprocess.run(command, check=True, pass_fds=(lock.fileno(),))
            write_report(run, metadata)
    print(run / "report.md")


if __name__ == "__main__":
    main()
