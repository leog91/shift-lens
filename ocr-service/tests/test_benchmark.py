import json
import sqlite3
from pathlib import Path

from benchmark.dataset import Dataset, ExpectedRow, export_candidates
from benchmark.metrics import score_daily_sheet, transcription_errors
from PIL import Image
import pytest


def test_matching_counts_missing_unexpected_invalid_and_association():
    truth = [
        ExpectedRow(name="Example One", employeeId="one", start="09:00", finish="17:00", breakMinutes=30),
        ExpectedRow(name="Example Two", start="10:00"),
    ]
    result = score_daily_sheet(truth, [
        {"rawEmployeeName": " Example   ONE ", "matchedEmployeeId": "two",
         "start": {"normalisedValue": "09:00"}, "finish": {"normalisedValue": "17:70"},
         "break": {"minutes": 0}},
        {"rawEmployeeName": "Unlisted", "start": {"rawValue": "?"}},
        {"rawEmployeeName": "Unused label"},
    ])
    assert not result["complete"]
    assert {key: result["counts"][key] for key in ("matched", "missing", "unexpected", "wrongEmployee")} == {
        "matched": 1, "missing": 1, "unexpected": 1, "wrongEmployee": 1,
    }
    assert result["fields"]["finish"]["invalid"] == 1
    assert result["fields"]["breakMinutes"]["incorrect"] == 1
    assert result["workMinuteInputs"][0]["actual"] is None
    assert transcription_errors("Clock 09:00", [{"text": "Clock 09:01"}]) == {
        "characterEdits": 1, "characters": 11, "wordEdits": 1, "words": 2,
    }


def test_snapshot_is_read_only_profile_local_and_requires_source_review(tmp_path):
    profile = tmp_path / "profile"
    (profile / "data").mkdir(parents=True)
    (profile / "photo-inbox").mkdir()
    original = profile / "photo-inbox/synthetic.png"
    Image.new("RGB", (20, 20)).save(original)
    outside = tmp_path / "other.png"
    Image.new("RGB", (20, 20)).save(outside)
    (profile / "photo-inbox/other.png").symlink_to(outside)
    database = profile / "data/shiftlens.sqlite"
    db = sqlite3.connect(database)
    db.executescript("""
        CREATE TABLE companies(id TEXT);
        INSERT INTO companies VALUES ('one');
        CREATE TABLE local_weeks(id TEXT, company_id TEXT);
        INSERT INTO local_weeks VALUES ('week', 'one'), ('other-week', 'other');
        CREATE TABLE local_documents(id TEXT, week_id TEXT, document_type TEXT, path TEXT, document_date TEXT);
        INSERT INTO local_documents VALUES
            ('paper', 'week', 'daily_sheet', 'photo-inbox/synthetic.png', '2026-07-06'),
            ('link', 'week', 'daily_sheet', 'photo-inbox/other.png', '2026-07-06'),
            ('other-paper', 'other-week', 'daily_sheet', 'photo-inbox/synthetic.png', '2026-07-06');
        CREATE TABLE local_employees(id TEXT, display_name TEXT, company_id TEXT);
        INSERT INTO local_employees VALUES ('person', 'Fictional', 'one'), ('other', 'Other fictional', 'other');
        CREATE TABLE local_employee_aliases(employee_id TEXT, alias TEXT);
        CREATE TABLE local_shifts(id TEXT, source_document_id TEXT, employee_id TEXT, employee_name TEXT, date TEXT,
            start_time TEXT, finish_time TEXT, break_minutes INT, corrections_json TEXT, weekly_review_json TEXT, week_id TEXT, status TEXT);
        INSERT INTO local_shifts VALUES
            ('confirmed', 'paper', 'person', 'Fictional', '2026-07-06', '09:00', '17:00', 0, '[{}]', '[]', 'week', 'confirmed'),
            ('linked', 'link', 'person', 'Fictional', '2026-07-06', '09:00', '17:00', 0, '[]', '[]', 'week', 'confirmed'),
            ('uncertain', 'paper', 'person', 'Fictional', '2026-07-06', '09:00', '17:00', 0, '[]', '[]', 'week', 'uncertain'),
            ('other', 'other-paper', 'other', 'Other fictional', '2026-07-06', '09:00', '17:00', 0, '[]', '[]', 'other-week', 'confirmed');
    """)
    db.close()
    before = database.read_bytes(), original.read_bytes()
    output = tmp_path / "output"
    count, excluded = export_candidates(profile, output, "example", "1")
    assert count == 1 and excluded["missingOrUnsupportedSource"] == 1
    data = Dataset.model_validate_json((output / "dataset.json").read_text())
    assert len(data.knownEmployees) == 1 and data.documents[0].id == "paper"
    assert data.documents[0].expectedRows is None
    assert (output / data.documents[0].image).read_bytes() == before[1]
    reference = json.loads((output / "reference-only.json").read_text())
    assert [row["shiftId"] for row in reference["operationalRowsByDocument"]["paper"]] == ["confirmed"]
    assert reference["operationalRowsByDocument"]["paper"][0]["hasCorrections"]
    with pytest.raises(FileExistsError):
        export_candidates(profile, output, "example", "1")
    with pytest.raises(ValueError, match="operational storage"):
        export_candidates(profile, profile / "data/output", "example", "1")
    assert (database.read_bytes(), original.read_bytes()) == before


def test_public_fixture_is_valid():
    fixture = Path(__file__).parents[1] / "benchmark/sample/dataset.json"
    data = Dataset.model_validate_json(fixture.read_text())
    assert data.documents[0].expectedRows[2].start is None
