import pytest

from app.schemas import BoundingBox, TextDetection
from app.table_parser import parse_roster_rows


def cell(text, x, y=100):
    return TextDetection(text=text, confidence=0.95, boundingBox=BoundingBox(x=x, y=y, width=30, height=10))


def roster(raw, missing=()):
    headers = [cell(day, (index + 1) * 100, 10) for index, day in enumerate(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) if index not in missing]
    return headers + [cell("Example", 10), cell(raw, 100)]


def parse(detections):
    return parse_roster_rows(detections, [{"id": "example", "displayName": "Example", "aliases": []}], "2026-04-06", {"monday": "22:00"})


@pytest.mark.parametrize("raw,start,finish", [
    ("7.30 - 4", "07:30", "16:00"),
    ("7.30 - 3", "07:30", "15:00"),
    ("730-4", "07:30", "16:00"),
    ("7 - 4", "07:00", "16:00"),
    ("07:30 - 16:00", "07:30", "16:00"),
    ("16:00 - 04:00", "16:00", "04:00"),
    ("3 - 1", "15:00", "01:00"),
    ("2 - 9", "14:00", "21:00"),
    ("9.30 − 3", "09:30", "15:00"),
    ("9.30 — 3", "09:30", "15:00"),
    ("4 - close", "16:00", "22:00"),
])
def test_roster_clock_proposals_preserve_raw_and_require_review(raw, start, finish):
    row = parse(roster(raw))[0]
    assert (row.start.normalisedValue, row.finish.normalisedValue) == (start, finish)
    assert row.rawRosterCell == raw
    assert row.break_ is None
    assert row.reviewRequired
    assert any("confirm" in reason.lower() for reason in row.reviewReasons)


def test_two_missing_weekday_headers_use_consistent_grid_and_flag_date():
    row = parse(roster("9 - 4", missing=(0, 6)))[0]
    assert row.date == "2026-04-06"
    assert any("column inferred" in reason for reason in row.reviewReasons)


def test_insufficient_weekday_anchors_do_not_guess_grid():
    assert parse(roster("9 - 4", missing=(0, 1, 2, 3))) == []


def test_irregular_weekday_anchors_do_not_guess_grid():
    detections = roster("9 - 4", missing=(0, 6))
    detections[2].boundingBox.x += 300
    assert parse(detections) == []


@pytest.mark.parametrize("raw", ["24:00 - 4", "9.99 - 4", "9 - 25"])
def test_invalid_roster_clocks_are_not_published(raw):
    assert parse(roster(raw)) == []


def test_manual_time_assignment_preserves_raw_cell():
    row = parse(roster("stock"))[0]
    assert row.assignmentType == "stock"
    assert row.rawRosterCell == "stock"
    assert row.start is None and row.finish is None


@pytest.mark.parametrize("raw", ["9.30", "close"])
def test_incomplete_cells_remain_visible_without_inventing_times(raw):
    row = parse(roster(raw))[0]
    assert row.rawRosterCell == raw
    assert row.start is None and row.finish is None
    assert row.reviewRequired


def test_close_without_business_time_stays_unresolved():
    rows = parse_roster_rows(roster("4 - close"), [], "2026-04-06", {})
    assert len(rows) == 1
    row = rows[0]
    assert row.rawRosterCell == "4 - close"
    assert row.finish.rawValue == "CLOSE"
    assert row.finish.normalisedValue is None
    assert row.reviewRequired
    assert any("No closing time is configured" in reason for reason in row.reviewReasons)


def test_unregistered_printed_employee_is_not_silently_lost_or_guessed():
    detections = roster("9 - 4")
    detections[-2].text = "New Person"
    row = parse(detections)[0]
    assert row.rawEmployeeName == "New Person"
    assert row.matchedEmployeeId is None
    assert row.rawRosterCell == "9 - 4"
    assert row.reviewRequired


def test_short_morning_finish_requires_am_pm_disambiguation():
    row = parse(roster("7.30 - 8"))[0]
    assert row.start.normalisedValue == "07:30"
    assert row.finish.normalisedValue is None
    assert row.finish.alternativeInterpretations == ["08:00", "20:00"]
    assert row.finish.rawValue == "8"
