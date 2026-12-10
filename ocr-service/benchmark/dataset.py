"""Prepare private, source-reviewable datasets without opening the app store."""
import argparse
from contextlib import closing
from hashlib import file_digest, sha256
import json
from pathlib import Path
import shutil
import sqlite3
from tempfile import TemporaryDirectory
from typing import Literal
from datetime import date

from pydantic import BaseModel, Field, model_validator


ROOT = Path(__file__).resolve().parents[2]
PRIVATE_ROOT = ROOT / "reports" / "ocr-benchmarks"
IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}


def private_path(relative: str) -> Path:
    target = (PRIVATE_ROOT / relative).resolve()
    if not PRIVATE_ROOT in target.parents:
        raise ValueError(f"Choose a path under {PRIVATE_ROOT}.")
    return target


def file_hash(path: Path) -> str:
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


class ExpectedRow(BaseModel):
    name: str = Field(min_length=1)
    start: str | None = Field(default=None, pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    finish: str | None = Field(default=None, pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    breakMinutes: int | None = Field(default=None, ge=0, strict=True)
    employeeId: str | None = None


class Document(BaseModel):
    id: str
    image: str
    sha256: str | None = None
    documentType: Literal["daily_sheet", "roster", "payslip"]
    contextDate: date | None = None
    subset: Literal["review", "tune", "evaluation"]
    tags: list[str] = Field(default_factory=list)
    sourceReview: Literal["pending", "complete"]
    expectedRows: list[ExpectedRow] | None = None
    transcript: str | None = None

    @model_validator(mode="after")
    def require_source_review(self):
        if self.sourceReview == "pending" and (self.expectedRows is not None or self.transcript is not None):
            raise ValueError("Only completed source reviews can supply expected values.")
        if self.expectedRows is not None and self.documentType != "daily_sheet":
            raise ValueError("Structured scoring currently supports daily sheets only.")
        return self


class Dataset(BaseModel):
    schemaVersion: Literal[1]
    id: str
    version: str
    knownEmployees: list[dict] = Field(default_factory=list)
    documents: list[Document]

    @model_validator(mode="after")
    def unique_document_ids(self):
        if len({doc.id for doc in self.documents}) != len(self.documents):
            raise ValueError("Document IDs must be unique.")
        return self


def export_candidates(profile: Path, target: Path, dataset_id: str, dataset_version: str):
    profile, target = profile.resolve(), target.resolve()
    if profile == target or any(profile / folder in target.parents or target == profile / folder
                                for folder in ("photo-inbox", "data")):
        raise ValueError("Keep benchmark datasets outside operational storage.")
    if target.exists():
        raise FileExistsError(target)
    database = profile / "data" / "shiftlens.sqlite"
    inbox = (profile / "photo-inbox").resolve()
    if database.resolve() != database or inbox != profile / "photo-inbox":
        raise ValueError("Profile database and inbox must not resolve outside the profile.")
    target.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db, TemporaryDirectory(dir=target.parent) as temp:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        companies = db.execute("SELECT id FROM companies").fetchall()
        if len(companies) != 1:
            raise ValueError("Expected exactly one company in the selected SQLite profile.")
        company = companies[0]["id"]
        shifts = db.execute("""
            SELECT s.id, s.source_document_id, s.employee_id, s.employee_name, s.date,
                   s.start_time, s.finish_time, s.break_minutes, s.corrections_json,
                   s.weekly_review_json, d.path, d.document_date
            FROM local_shifts s
            JOIN local_weeks w ON w.id = s.week_id
            LEFT JOIN local_documents d ON d.id = s.source_document_id AND d.week_id = w.id
                AND d.document_type = 'daily_sheet'
            WHERE s.status = 'confirmed' AND w.company_id = ?
            ORDER BY s.source_document_id, s.id
        """, (company,)).fetchall()
        employees = db.execute("SELECT id, display_name FROM local_employees WHERE company_id = ? ORDER BY id", (company,))
        known = [{"id": row["id"], "displayName": row["display_name"], "aliases": [
            alias[0] for alias in db.execute("SELECT alias FROM local_employee_aliases WHERE employee_id = ? ORDER BY alias", (row["id"],))
        ]} for row in employees]

        staging = Path(temp) / "snapshot"
        staging.mkdir(mode=0o700)
        (staging / "images").mkdir()
        documents = {}
        excluded = {"noDirectDailySheetLink": 0, "missingOrUnsupportedSource": 0}
        references = {}
        for row in shifts:
            if not row["path"]:
                excluded["noDirectDailySheetLink"] += 1
                continue
            source = (profile / row["path"]).resolve()
            suffix = source.suffix.lower()
            if inbox not in source.parents or suffix not in IMAGE_TYPES or not source.is_file():
                excluded["missingOrUnsupportedSource"] += 1
                continue
            doc_id = row["source_document_id"]
            if doc_id not in documents:
                filename = f"images/{sha256(doc_id.encode()).hexdigest()}{suffix}"
                shutil.copyfile(source, staging / filename)
                documents[doc_id] = {
                    "id": doc_id, "image": filename, "sha256": file_hash(staging / filename),
                    "documentType": "daily_sheet", "contextDate": row["document_date"], "subset": "review",
                    "sourceReview": "pending", "expectedRows": None,
                }
                references[doc_id] = []
            references[doc_id].append({
                "shiftId": row["id"], "employeeId": row["employee_id"], "canonicalName": row["employee_name"],
                "date": row["date"], "start": row["start_time"], "finish": row["finish_time"],
                "breakMinutes": row["break_minutes"], "hasCorrections": bool(json.loads(row["corrections_json"])),
                "hasWeeklyReview": bool(json.loads(row["weekly_review_json"])),
            })
        manifest = Dataset.model_validate({
            "schemaVersion": 1, "id": dataset_id, "version": dataset_version,
            "knownEmployees": known, "documents": list(documents.values()),
        })
        (staging / "dataset.json").write_text(manifest.model_dump_json(indent=2), encoding="utf-8")
        (staging / "reference-only.json").write_text(json.dumps({
            "excludedRows": excluded, "operationalRowsByDocument": references,
        }, indent=2), encoding="utf-8")
        staging.rename(target)
    return len(documents), excluded


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", required=True, type=Path)
    parser.add_argument("--output", required=True, help="Name under reports/ocr-benchmarks")
    parser.add_argument("--id", required=True)
    parser.add_argument("--version", required=True)
    args = parser.parse_args()
    count, excluded = export_candidates(args.profile, private_path(args.output), args.id, args.version)
    print(f"Exported {count} source-review candidates. Excluded rows: {excluded}.")


if __name__ == "__main__":
    main()
