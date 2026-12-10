"""Summarize layout trials without copying OCR text into the report."""
import argparse
from collections import Counter
import json
from math import ceil, log10
from xml.sax.saxutils import escape

from .dataset import PRIVATE_ROOT, ROOT


MODELS = {
    "paddle-v6": ("PP-OCRv6 original", "Existing coordinate parser control; separates layout gains from changes to the task."),
    "pp-structure-v3": ("PP-StructureV3", "Native Paddle layout and table structure, using the existing GPU runtime family."),
    "granite": ("Granite-Docling 258M", "Small DocTags vision model; tests whether a lightweight markup model preserves cells."),
    "hunyuan": ("HunyuanOCR 1.5", "Small document specialist with native HTML table output."),
    "deepseek": ("DeepSeek-OCR-2", "Grounded document-to-Markdown model; tests text recognition and associations separately."),
    "dots": ("dots.ocr", "Layout categories, bounding boxes, and HTML tables in one local model."),
}
PUBLIC_ID = "shiftlens-fictional-layout"
OPERATIONAL_ID = "local-daily-sheets-2026-W49"


def rate(numerator, denominator):
    return f"{100 * numerator / denominator:.1f}%" if denominator else "—"


def number(value, decimals=2):
    return f"{value:.{decimals}f}" if value is not None else "—"


def from_run(model, run):
    summary = json.loads((run / "summary.json").read_text())
    datasets = {}
    for data in summary["datasets"]:
        dataset = data["id"]
        rows = [json.loads(path.read_text()) for path in sorted((run / dataset).glob("warm-*.json"))]
        trials = [row["accuracy"]["structured"] for row in rows if row.get("accuracy", {}).get("structured")]
        identified = sum(row["counts"]["matched"] for row in trials)
        missed = sum(row["counts"]["missing"] for row in trials)
        extra = sum(row["counts"]["unexpected"] for row in trials)
        text = [row["accuracy"]["transcription"] for row in rows if row.get("accuracy", {}).get("transcription")]
        successes = [row for row in rows if "response" in row]
        data.update({
            "rowPrecision": rate(identified, identified + extra), "rowRecall": rate(identified, identified + missed),
            "rowF1": rate(2 * identified, 2 * identified + extra + missed),
            "fullRows": sum(row["counts"]["exactRecords"] for row in trials),
            "fields": {
                field: (sum(row["fields"][field]["correct"] for row in trials),
                        sum(row["fields"][field]["expected"] for row in trials))
                for field in ("start", "finish", "breakMinutes")
            },
            "cer": rate(sum(row["characterEdits"] for row in text), sum(row["characters"] for row in text)),
            "wer": rate(sum(row["wordEdits"] for row in text), sum(row["words"] for row in text)),
            "usablePages": sum(bool(row["response"]["rows"]) for row in successes),
            "errors": [row["error"] for row in rows if "error" in row],
            "noProposalWarnings": dict(Counter(
                warning for row in successes if not row["response"]["rows"]
                for warning in row["response"].get("qualityWarnings", [])
            )),
            "torchPeakMiB": max((row["response"].get("torchPeakAllocatedMiB", 0) for row in successes), default=0),
        })
        datasets[dataset] = data
    return model, {"run": run.name, **summary, "byDataset": datasets}


def public_chart(runs):
    """Only chart known fictional-fixture scores and timings."""
    plot = [(label, runs.get(model, {}).get("byDataset", {}).get(PUBLIC_ID, {}))
            for model, (label, _) in MODELS.items()]
    largest = max((profile.get("medianWarmSeconds") or 0 for _, profile in plot), default=0)
    span = max(3, ceil(log10(max(1, largest))) + 1)

    def x(seconds):
        return 246 + 440 * (log10(max(0.1, seconds)) + 1) / span

    image = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="820" height="580" viewBox="0 0 820 580" role="img" aria-labelledby="title description">',
        '<title id="title">ShiftLens fictional layout benchmark</title>',
        '<desc id="description">Bar charts for median warm seconds per fictional sheet and exact known clock and break fields. Values are also in the Markdown table.</desc>',
        '<rect x="1" y="1" width="818" height="578" rx="12" fill="#f8fafc" stroke="#cbd5e1"/>',
        '<g fill="#0f172a" font-family="system-ui,sans-serif" font-size="13">',
        '<text x="24" y="34" font-size="21" font-weight="700">OCR model comparison · fictional sheets</text>',
        '<text x="24" y="65" font-size="14" font-weight="600">Median warm seconds per sheet · logarithmic scale</text>',
    ]
    for exponent in range(-1, span):
        tick = x(10**exponent)
        image.append(f'<path d="M{tick:.1f} 78V261" stroke="#cbd5e1"/>'
                     f'<text x="{tick:.1f}" y="281" text-anchor="middle" fill="#475569">{10**exponent:g} s</text>')
    for index, (label, data) in enumerate(plot):
        y = 81 + index * 30
        image.append(f'<text x="24" y="{y + 15}">{escape(label)}</text>')
        seconds = data.get("medianWarmSeconds")
        if seconds is None:
            image.append(f'<text x="246" y="{y + 15}" fill="#475569">Not measured</text>')
        else:
            endpoint = x(seconds)
            image.append(f'<rect x="246" y="{y}" width="{max(2, endpoint - 246):.1f}" height="19" rx="3" fill="#0369a1"/>'
                         f'<text x="{endpoint + 8:.1f}" y="{y + 15}">{seconds:.2f} s</text>')
    image.append('<text x="24" y="330" font-size="14" font-weight="600">Exact source-known clock and break fields</text>')
    for index, (label, data) in enumerate(plot):
        y = 346 + index * 30
        image.append(f'<text x="24" y="{y + 15}">{escape(label)}</text>')
        known = sum(counts[1] for counts in data.get("fields", {}).values())
        correct = sum(counts[0] for counts in data.get("fields", {}).values())
        if not known:
            image.append(f'<text x="246" y="{y + 15}" fill="#475569">Not scored</text>')
        else:
            width = correct / known * 410
            image.append(f'<rect x="246" y="{y}" width="410" height="19" rx="3" fill="#e2e8f0"/>'
                         f'<rect x="246" y="{y}" width="{width:.1f}" height="19" rx="3" fill="#0e7490"/>'
                         f'<text x="666" y="{y + 15}">{correct}/{known}</text>')
    image.append('<text x="24" y="552" fill="#475569">Printed fictional pages; these scores do not estimate handwriting accuracy.</text></g></svg>')
    return "\n".join(image) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publish-fictional-chart", action="store_true",
                        help="Also write the fictional-only SVG in docs/ocr.")
    args = parser.parse_args()
    runs = {}
    attempts = {}
    for model in MODELS:
        candidates = sorted(PRIVATE_ROOT.glob(f"layout-trial-{model}*"), key=lambda path: path.stat().st_mtime)
        for candidate in candidates:
            if (candidate / "summary.json").exists():
                key, value = from_run(model, candidate)
                attempts.setdefault(key, []).append(value)
                if key not in runs or value["datasets"] or not runs[key]["datasets"]:
                    runs[key] = value
    lines = ["# ShiftLens GPU document model comparison", "",
             "Hardware: RTX 4070, 12,282 MiB VRAM, WSL2. All timed inference used local input copies.", "",
             "## Why these configurations", ""]
    lines.extend(f"- **{label}:** {rationale}" for label, rationale in MODELS.values())
    lines.extend(["", "## Source-reviewed fictional sheets", "",
                  "![Fictional-sheet warm latency and exact field comparison](layout-model-comparison.svg)", "",
                  "| Configuration | Usable pages | Row precision | Row recall | Row F1 | Start | Finish | Break | CER / WER |",
                  "|---|---:|---:|---:|---:|---:|---:|---:|---:|"])
    for model, (label, _) in MODELS.items():
        profile = runs.get(model, {}).get("byDataset", {}).get(PUBLIC_ID)
        if not profile:
            lines.append(f"| {label} | — | — | — | — | — | — | — | — |")
            continue
        fields = ["%s/%s" % counts for counts in profile["fields"].values()]
        lines.append("| " + " | ".join([label, f"{profile['usablePages']}/{profile['samples']}",
                       profile["rowPrecision"], profile["rowRecall"], profile["rowF1"], *fields,
                       f"{profile['cer']} / {profile['wer']}"]) + " |")
    lines.extend(["", "Precision/recall/F1 match rows by normalized printed name. Numeric and clock cells are exact; unknown ground truth is excluded. "
                  "CER/WER are shown only for providers returning whole-page OCR text. Failed calls count as missed fields.", "",
                  "## Precision, latency, and hardware", "",
                  "| Configuration | Arithmetic | Init (s) | First call (s) | Warm median synthetic (s) | Warm median real (s) |"
                  " Peak worker RAM (MiB) | GPU whole device, initial → peak (MiB) | Torch peak allocated (MiB) |",
                  "|---|---|---:|---:|---:|---:|---:|---:|---:|"])
    for model, (label, _) in MODELS.items():
        data = runs.get(model, {})
        synthetic = data.get("byDataset", {}).get(PUBLIC_ID, {})
        real = data.get("byDataset", {}).get(OPERATIONAL_ID, {})
        gpu = data.get("gpuDeviceWide", {})
        vram = " → ".join(number(gpu.get(key), 0) for key in ("initialDeviceMiB", "peakDeviceMiB")) if gpu else "—"
        precision = data.get("provenance", {}).get("precision", "—")
        if precision == "Paddle default (no TensorRT)":
            precision = "FP32 configured (Paddle default; no TensorRT)"
        values = [label, precision, number(data.get("initializationSeconds")),
                  number(data.get("firstInferenceSeconds")), number(synthetic.get("medianWarmSeconds")),
                  number(real.get("medianWarmSeconds")),
                  number(max((d.get("peakRssKiB") or 0 for d in (synthetic, real)), default=0) / 1024 or None, 0),
                  vram, number(max((d.get("torchPeakMiB", 0) for d in (synthetic, real)), default=0) or None, 0)]
        lines.append("| " + " | ".join(values) + " |")
    lines.extend(["", "Model initialization and the first call are timed separately; downloads are excluded. GPU totals are sampled "
                  "for the whole device and include the desktop; Torch allocation is the process allocator's high-water mark. "
                  "Worker RSS includes loaded libraries and model allocations. Samples are too few for a useful P95.", "",
                  "## Agreement with confirmed records (local only)", "",
                  "| Model | Usable pages | Matched shifts | Both times match | Times and break match | Estimated edits to agree |",
                  "|---|---:|---:|---:|---:|---:|"])
    operational = PRIVATE_ROOT / "week-2026-W49-agreement.json"
    agreement = json.loads(operational.read_text())["results"] if operational.exists() else {}
    for model, data in runs.items():
        private = data["byDataset"].get(OPERATIONAL_ID, {})
        item = agreement.get(f"{data['run']}/{model}")
        if item:
            n = item["confirmedRows"]
            lines.append(f"| {MODELS[model][0]} | {private.get('usablePages', 0)}/{private.get('samples', 0)} | "
                         f"{item['matchedRows']}/{n} | {item['exactStartAndFinish']}/{n} | "
                         f"{item['exactAllComparableFields']}/{n} | {item['editsToAgreeWithConfirmed']} |")
    glm = agreement.get("week-2026-W49-glm-html/glm-ocr-q8")
    if glm:
        lines.extend(["", f"Previous same-week reference: GLM-OCR Q8 with the HTML prompt matched both times on "
                      f"{glm['exactStartAndFinish']}/{glm['confirmedRows']} shifts, with "
                      f"{glm['editsToAgreeWithConfirmed']} estimated edits and a {glm['warmMedian']:.2f} s warm median. "
                      "That separate trial includes local HTTP overhead; see [the weekly comparison](week-2026-W49-comparison.md)."])
    lines.extend(["", "This is agreement with confirmed records, not independent source truth. "
                  "An estimated edit is one inserted or removed proposal or one differing known field on an associated row. "
                  "A missing row costs one insertion in this proxy, even if it would take several manual entries. "
                  "Read edit counts together with coverage and exact fields.", "",
                  "## Runtime details and failures", ""])
    for model, (label, _) in MODELS.items():
        data = runs.get(model)
        if not data:
            lines.append(f"- **{label}:** No completed run recorded.")
            continue
        prov = data.get("provenance", {})
        source = f" `{prov['repository']}@{prov['revision']}`." if prov.get("repository") else ""
        versions = ", ".join(f"{key}={value}" for key, value in prov.get("versions", {}).items())
        errors = [*([data["initializationError"]] if "initializationError" in data else []),
                  *(err for dataset in data["byDataset"].values() for err in dataset["errors"])]
        version_note = f" {versions}." if versions else ""
        error = f" First error: {errors[0].splitlines()[0].rstrip('.')}." if errors else ""
        lines.append(f"- **{label}:** `{data['run']}/`.{source}{version_note}{error}")
        for earlier in attempts[model]:
            if earlier["run"] != data["run"] and earlier.get("initializationError"):
                message = earlier["initializationError"].splitlines()[0].rstrip(".")
                lines.append(f"  - Earlier setup attempt `{earlier['run']}/`: {message}.")
        for dataset, profile in data["byDataset"].items():
            warning_counts = profile["noProposalWarnings"]
            if warning_counts:
                details = "; ".join(f"{count} × {reason.rstrip('.')}" for reason, count in warning_counts.items())
                lines.append(f"  - `{dataset}`, no-proposal warnings: {details}.")
    path = PRIVATE_ROOT / "layout-model-comparison.md"
    path.write_text("\n".join(lines) + "\n")
    svg = public_chart(runs)
    (PRIVATE_ROOT / "layout-model-comparison.svg").write_text(svg)
    if args.publish_fictional_chart:
        (ROOT / "docs" / "ocr" / "layout-comparison.svg").write_text(svg)
    print(path)


if __name__ == "__main__":
    main()
