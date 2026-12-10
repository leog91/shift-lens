"""Score transcription separately from structured daily-sheet extraction."""
from collections import defaultdict, deque
import re
import unicodedata


def text_key(value):
    return " ".join(unicodedata.normalize("NFC", value or "").split()).casefold()


def edit_distance(expected, actual):
    previous = list(range(len(actual) + 1))
    for i, left in enumerate(expected, 1):
        current = [i]
        for j, right in enumerate(actual, 1):
            current.append(min(current[-1] + 1, previous[j] + 1, previous[j - 1] + (left != right)))
        previous = current
    return previous[-1]


def transcription_errors(transcript, detected_text):
    expected = text_key(transcript)
    if not expected or detected_text is None:
        return None
    actual = text_key(" ".join(item["text"] for item in detected_text))
    return {"characterEdits": edit_distance(expected, actual), "characters": len(expected),
            "wordEdits": edit_distance(expected.split(), actual.split()), "words": len(expected.split())}


def score_daily_sheet(expected, extracted):
    by_name = defaultdict(deque)
    for row in extracted:
        # A printed blank template label is not a worked row. Unreadable ink
        # remains a row if the parser kept a cell for it.
        if any(row.get(field) is not None for field in ("start", "finish", "break")):
            by_name[text_key(row.get("rawEmployeeName"))].append(row)
    counts = dict(records=len(expected), matched=0, missing=0, unexpected=0, exactRecords=0,
                  wrongEmployee=0, scoredEmployee=0, unavailable=0, corrections=0)
    fields = {name: dict(expected=0, correct=0, missing=0, invalid=0, incorrect=0) for name in ("start", "finish", "breakMinutes")}
    examples = []
    impact = []

    for truth in expected:
        choices = by_name[text_key(truth.name)]
        row = choices.popleft() if choices else None
        counts["matched" if row else "missing"] += 1
        row_errors = []
        if row and truth.employeeId is not None:
            counts["scoredEmployee"] += 1
            if row.get("matchedEmployeeId") != truth.employeeId:
                counts["wrongEmployee"] += 1
                row_errors.append("employeeAssociation")
        for name, stats in fields.items():
            value = getattr(truth, name)
            if value is None:
                counts["unavailable"] += 1
                continue
            stats["expected"] += 1
            cell = (row or {}).get("break" if name == "breakMinutes" else name) or {}
            observed = cell.get("minutes" if name == "breakMinutes" else "normalisedValue")
            valid = (type(observed) is int and observed >= 0 if name == "breakMinutes"
                     else isinstance(observed, str) and re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", observed))
            if not valid:
                kind = "invalid" if observed is not None or cell.get("rawValue") else "missing"
            else:
                kind = "correct" if observed == value else "incorrect"
            stats[kind] += 1
            if kind != "correct":
                row_errors.append(name)
        if row is None:
            examples.append({"kind": "missing", "expected": truth.model_dump()})
            counts["corrections"] += 1
        elif row_errors:
            examples.append({"kind": "fieldErrors", "fields": row_errors, "expected": truth.model_dump(), "actual": row})
            counts["corrections"] += len(row_errors)
        elif all(getattr(truth, name) is not None for name in fields):
            counts["exactRecords"] += 1
        if all(getattr(truth, name) is not None for name in fields):
            impact.append({
                "expected": {name: getattr(truth, name) for name in fields},
                "actual": {
                    "start": ((row or {}).get("start") or {}).get("normalisedValue"),
                    "finish": ((row or {}).get("finish") or {}).get("normalisedValue"),
                    "breakMinutes": ((row or {}).get("break") or {}).get("minutes"),
                } if row and "employeeAssociation" not in row_errors else None,
            })
    for rows in by_name.values():
        counts["unexpected"] += len(rows)
        examples.extend({"kind": "unexpected", "actual": row} for row in rows)
    counts["corrections"] += counts["unexpected"]
    return {"counts": counts, "fields": fields, "examples": examples, "workMinuteInputs": impact,
            "complete": not examples and counts["unavailable"] == 0}
