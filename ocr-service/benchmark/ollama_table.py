"""Local GLM-OCR experiment; no operational database or external inference."""
import argparse
import base64
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from statistics import median
from time import perf_counter
from urllib.request import ProxyHandler, Request, build_opener

from PIL import Image

from app.schemas import DailyRow, ExtractedValue
from app.table_parser import match_employee_name, normalise_name
from .dataset import Dataset, file_hash, private_path
from .metrics import score_daily_sheet


MODEL = "glm-ocr:q8_0"
HOST = "http://127.0.0.1:11439"
PROMPT = "Table Recognition:"
HTML_PROMPT = (
    "Table Recognition: Return one HTML table with columns Name, Start, Finish, and Break. "
    "Copy exactly the visible cells. Keep empty or unreadable cells empty. "
    "Do not infer the contents of any cell. Ignore food and notes."
)
OPTIONS = {"temperature": 0, "seed": 42, "num_ctx": 8192, "num_predict": 4096}
LOCAL = build_opener(ProxyHandler({}))
FIELDS = {
    "name": {"name", "employeename", "employee", "staffname", "staff"},
    "start": {"start", "starttime", "timestart", "clockin", "timein"},
    "finish": {"finish", "finishtime", "timefinish", "end", "endtime", "clockout", "timeout"},
    "break": {"break", "breaktime", "breakminutes", "breakmins"},
}


def api(path, body=None):
    payload = json.dumps(body).encode() if body is not None else None
    with LOCAL.open(Request(HOST + path, data=payload, headers={"Content-Type": "application/json"}), timeout=600) as response:
        return json.load(response)


class TableReader(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables = []
        self.table = self.row = self.cell = None
        self.unsupported_spans = False

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.table = []
        elif tag == "tr" and self.table is not None:
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = []
            if any(name in ("rowspan", "colspan") and value != "1" for name, value in attrs):
                self.unsupported_spans = True
        elif tag == "br" and self.cell is not None:
            self.cell.append(" ")

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None and self.row is not None:
            self.row.append("".join(self.cell).strip())
            self.cell = None
        elif tag == "tr" and self.row is not None and self.table is not None:
            self.table.append(self.row)
            self.row = None
        elif tag == "table" and self.table is not None:
            self.tables.append(self.table)
            self.table = None

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)


def tables_in(output):
    reader = TableReader()
    reader.feed(output)
    if reader.tables:
        return reader.tables, reader.unsupported_spans
    rows = []
    for line in output.splitlines():
        line = line.strip()
        if line.startswith("|") and line.endswith("|"):
            cells = [cell.strip() for cell in line[1:-1].split("|")]
            if not all(re.fullmatch(r":?-{2,}:?", cell) for cell in cells):
                rows.append(cells)
    return [rows], False


def extract_cell(value, field):
    if not value:
        return None
    if field == "break":
        duration = re.fullmatch(r"(\d{1,3})\s*(?:min(?:ute)?s?|m)?", value, re.I)
        minutes = int(duration[1]) if duration else None
        if value.casefold() in {"no", "nil", "none"}:
            minutes = 0
        return ExtractedValue(rawValue=value, minutes=minutes)
    clock = re.fullmatch(r"([01]?\d|2[0-3])[:.]([0-5]\d)", value)
    return ExtractedValue(rawValue=value, normalisedValue=f"{int(clock[1]):02}:{clock[2]}" if clock else None)


def normalize(output, people):
    tables, unsupported_spans = tables_in(output)
    if unsupported_spans:
        return [], ["Table has merged cells; no positions were guessed."]
    matches = {normalise_name(label): person for person in people for label in [person["displayName"], *person["aliases"]]}
    results = []
    warnings = []
    for table in tables:
        for offset, header in enumerate(table):
            names = [normalise_name(name) for name in header]
            columns = {field: [index for index, name in enumerate(names) if name in aliases] for field, aliases in FIELDS.items()}
            if any(len(indices) != 1 for indices in columns.values()):
                continue
            for row in table[offset + 1:]:
                if len(row) != len(header):
                    warnings.append("Skipped a row with a different number of cells than its header.")
                    continue
                cells = {field: row[indices[0]] for field, indices in columns.items()}
                label = cells.pop("name")
                if not any(cells.values()):
                    continue
                person, _ = match_employee_name(label, matches)
                result = DailyRow.model_validate({
                    "rowIndex": len(results), "rawEmployeeName": label or None,
                    "matchedEmployeeId": person["id"] if person else None,
                    "matchedEmployeeName": person["displayName"] if person else None,
                    **{field: extract_cell(value, field) for field, value in cells.items()},
                    "reviewRequired": True, "reviewReasons": ["Review generated table cells against the source."],
                })
                results.append(result.model_dump(by_alias=True))
            break
    if not results:
        warnings.append("No rows under an unambiguous Name, Start, Finish and Break header.")
    return results, warnings


def measure(document, image, people, prompt):
    with Image.open(image) as source:
        width, height = source.size
    started = perf_counter()
    body = {"model": MODEL, "prompt": prompt, "options": OPTIONS, "stream": False, "keep_alive": "5m",
            "images": [base64.b64encode(image.read_bytes()).decode()]}
    response = api("/api/generate", body)
    rows, warnings = normalize(response["response"], people)
    elapsed = perf_counter() - started
    worker = next((model for model in api("/api/ps")["models"] if model.get("name") == MODEL), None)
    if not worker or not worker.get("size_vram") or worker["size_vram"] < worker["size"]:
        raise RuntimeError("GLM-OCR was not fully GPU-resident according to the Ollama process report.")
    if response.get("done_reason") == "length":
        warnings.append("GLM output hit the token limit; partial rows were not scored.")
        rows = []
    accuracy = {}
    if document.expectedRows is not None:
        accuracy["structured"] = score_daily_sheet(document.expectedRows, rows)
    return {"documentId": document.id, "width": width, "height": height, "seconds": elapsed,
            "response": {"rows": rows, "qualityWarnings": warnings, "rawTable": response["response"],
                         "executionDevice": "gpu", "timingsNanoseconds": {
                             key: value for key, value in response.items() if key.endswith("_duration")}},
            "gpuBytesReportedByOllama": worker["size_vram"], "accuracy": accuracy,
            "doneReason": response.get("done_reason")}


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2))


def run(dataset_path, run_path, prompt):
    dataset = Dataset.model_validate_json(dataset_path.read_text())
    if not dataset.documents or any(doc.documentType != "daily_sheet" for doc in dataset.documents):
        raise ValueError("The GLM table trial needs a daily-sheet dataset.")
    paths = [(dataset_path.parent / doc.image).resolve() for doc in dataset.documents]
    for doc, image in zip(dataset.documents, paths):
        if dataset_path.parent not in image.parents or (doc.sha256 and file_hash(image) != doc.sha256):
            raise ValueError("Dataset path or checksum did not match its snapshot.")
    installed = next((model for model in api("/api/tags")["models"] if model["name"] == MODEL), None)
    if not installed or installed.get("remote_host") or installed.get("remote_model"):
        raise RuntimeError(f"Pull the local {MODEL} model before running the trial.")
    metadata = {"model": MODEL, "modelDigest": installed["digest"], "modelBytes": installed["size"],
                "inferenceRuntime": "ollama", "extractionMethod": "native-table",
                "version": api("/api/version")["version"], "prompt": prompt, "options": OPTIONS,
                "adapterSha256": file_hash(Path(__file__)), "datasetSha256": file_hash(dataset_path),
                "images": {doc.id: file_hash(image) for doc, image in zip(dataset.documents, paths)}}
    run_path.mkdir(mode=0o700, parents=True)
    output = run_path / "glm-ocr-q8"
    output.mkdir()
    write_json(run_path / "run.json", metadata)
    api("/api/generate", {"model": MODEL, "keep_alive": 0, "stream": False})
    cold = measure(dataset.documents[0], paths[0], dataset.knownEmployees, prompt)
    write_json(output / "cold-0.json", cold)
    warm = []
    for index, (doc, path) in enumerate(zip(dataset.documents, paths)):
        sample = measure(doc, path, dataset.knownEmployees, prompt)
        write_json(output / f"warm-{index:04}-0000.json", sample)
        warm.append(sample)
    summary = {"results": {"glm-ocr-q8": {"provenance": {"executionDevice": "gpu", **metadata},
                "coldSeconds": [cold["seconds"]], "medianWarmSeconds": median(item["seconds"] for item in warm),
                "peakRssKiB": None, "pages": len(warm), "gpuBytesReportedByOllama": max(item["gpuBytesReportedByOllama"] for item in warm),
                "totalWarmSeconds": sum(item["seconds"] for item in warm)}}}
    write_json(run_path / "summary.json", summary)
    print(run_path / "summary.json")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", required=True, type=Path)
    parser.add_argument("--output", required=True, help="Name under reports/ocr-benchmarks")
    parser.add_argument("--prompt", choices=["native", "html"], default="html")
    args = parser.parse_args()
    run(args.dataset.resolve(), private_path(args.output), HTML_PROMPT if args.prompt == "html" else PROMPT)
