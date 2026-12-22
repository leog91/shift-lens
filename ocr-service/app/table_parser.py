import re
import unicodedata
from difflib import SequenceMatcher
from statistics import median

from .schemas import DailyRow, ExtractedValue, TextDetection


REFERENCE_TEXT_HEIGHT = 25.0


def detection_scale(detections: list[TextDetection]) -> float:
    """Scale the pixel tolerances below to the size of the text in this photo.

    They were tuned against sheets whose text is roughly 25px tall. A higher
    resolution photo of the same sheet needs proportionally wider windows, or
    the column cells fall outside them and the row is read as empty. Never
    tighten below the tuned values, so lower resolution photos are unaffected.
    """
    heights = sorted(item.boundingBox.height for item in detections if item.boundingBox and item.boundingBox.height > 0)
    if not heights:
        return 1.0
    return max(1.0, heights[len(heights) // 2] / REFERENCE_TEXT_HEIGHT)


def looks_like_time(value: str) -> bool:
    return bool(re.match(r"^\d{1,2}[:\.]\d{2}$", value.strip()))


def cluster_time_columns(detections: list[TextDetection], exclude_texts: set[str]) -> tuple[float | None, float | None]:
    """Infer Start and Finish column centres by clustering time-like cells horizontally."""
    time_cells = [
        d for d in detections
        if d.boundingBox
        and looks_like_time(d.text)
        and normalise_name(d.text) not in exclude_texts
    ]
    if len(time_cells) < 2:
        return None, None
    xs = sorted(detection_x(d) for d in time_cells)
    max_gap = 0
    split_idx = 0
    for i in range(1, len(xs)):
        gap = xs[i] - xs[i - 1]
        if gap > max_gap:
            max_gap = gap
            split_idx = i
    if max_gap < 30 or split_idx == 0 or split_idx == len(xs):
        return None, None
    start_x = sum(xs[:split_idx]) / split_idx
    finish_x = sum(xs[split_idx:]) / (len(xs) - split_idx)
    return start_x, finish_x


def assign_time_by_cluster(row: list[TextDetection], start_x: float, finish_x: float) -> tuple[ExtractedValue | None, ExtractedValue | None]:
    header_labels = {"name", "start", "ta", "finish", "break", "stafffood"}
    cells = [
        c for c in row
        if c.boundingBox
        and looks_like_time(c.text)
        and normalise_name(c.text) not in header_labels
    ]
    if not cells:
        return None, None
    cells.sort(key=lambda c: detection_x(c))
    if len(cells) == 1:
        item = cells[0]
        value = ExtractedValue(rawValue=item.text, confidence=item.confidence, boundingBox=item.boundingBox)
        if abs(detection_x(item) - start_x) <= abs(detection_x(item) - finish_x):
            return value, None
        return None, value
    # Leftmost time is start, rightmost is finish.
    start_item = cells[0]
    finish_item = cells[-1]
    start = ExtractedValue(rawValue=start_item.text, confidence=start_item.confidence, boundingBox=start_item.boundingBox)
    finish = ExtractedValue(rawValue=finish_item.text, confidence=finish_item.confidence, boundingBox=finish_item.boundingBox)
    return start, finish


def group_rows(detections: list[TextDetection], tolerance: float | None = None) -> list[list[TextDetection]]:
    if tolerance is None:
        tolerance = 18 * detection_scale(detections)
    sorted_items = sorted([d for d in detections if d.boundingBox], key=lambda d: d.boundingBox.y if d.boundingBox else 0)
    rows: list[list[TextDetection]] = []
    for item in sorted_items:
        y = item.boundingBox.y if item.boundingBox else 0
        if rows and rows[-1][0].boundingBox and abs(rows[-1][0].boundingBox.y - y) <= tolerance:
            rows[-1].append(item)
        else:
            rows.append([item])
    return rows


def group_columns(row: list[TextDetection]) -> list[TextDetection]:
    return sorted(row, key=lambda d: d.boundingBox.x if d.boundingBox else 0)


def normalise_name(value: str) -> str:
    return re.sub(r"[^a-z]", "", unicodedata.normalize("NFKD", value.lower()))


def detection_x(item: TextDetection) -> float:
    return item.boundingBox.x + item.boundingBox.width / 2 if item.boundingBox else 0


def detection_y(item: TextDetection) -> float:
    return item.boundingBox.y + item.boundingBox.height / 2 if item.boundingBox else 0


def find_header_x(detections: list[TextDetection], label: str) -> float | None:
    target = normalise_name(label)
    for item in detections:
        if normalise_name(item.text) == target:
            return detection_x(item)
    return None


def match_employee_name(value: str, matches: dict[str, dict]) -> tuple[dict | None, bool]:
    normalised = normalise_name(value)
    exact = matches.get(normalised)
    if exact:
        return exact, False
    # Printed labels can lose one character during OCR. Only use a close match for
    # longer names so a short, unrelated cell cannot create a row for an employee.
    if len(normalised) < 4:
        return None, False
    closest_name, similarity = max(
        ((name, SequenceMatcher(None, normalised, name).ratio()) for name in matches),
        key=lambda item: item[1],
        default=("", 0.0),
    )
    if similarity < 0.82:
        return None, False
    return matches[closest_name], True


def nearest_cell(row: list[TextDetection], x: float | None, scale: float = 1.0) -> ExtractedValue | None:
    if x is None:
        return None
    header_labels = {"name", "start", "ta", "finish", "break", "stafffood"}
    candidates = [item for item in row if item.boundingBox and normalise_name(item.text) not in header_labels and abs(detection_x(item) - x) < 95 * scale]
    if not candidates:
        return None
    item = min(candidates, key=lambda candidate: abs(detection_x(candidate) - x))
    return ExtractedValue(rawValue=item.text, confidence=item.confidence, boundingBox=item.boundingBox)


def parse_daily_rows(detections: list[TextDetection], known_employees: list[dict] | None = None) -> list[DailyRow]:
    scale = detection_scale(detections)
    if known_employees:
        header_x = {
            "start": find_header_x(detections, "Start"),
            "finish": find_header_x(detections, "Finish"),
            "break": find_header_x(detections, "Break"),
        }
        # Header midpoints bound each column: a blank break must never borrow
        # a finish time or food note, even on high-resolution scans.
        all_headers = sorted(x for x in [find_header_x(detections, label) for label in ["Name", "Start", "T&a", "Finish", "Break", "Staff food"]] if x is not None)
        def column_cell(row, key):
            x = header_x[key]
            if x is None:
                return None
            previous = max((other for other in all_headers if other < x), default=x - 120 * scale)
            following = min((other for other in all_headers if other > x), default=x + 120 * scale)
            bounded = [cell for cell in row if (previous + x) / 2 <= detection_x(cell) < (x + following) / 2]
            return nearest_cell(bounded, x, scale)

        matches: dict[str, dict] = {}
        employee_names: set[str] = set()
        for employee in known_employees:
            for name in [employee.get("displayName", ""), *employee.get("aliases", [])]:
                if name:
                    matches[normalise_name(name)] = employee
                    employee_names.add(normalise_name(name))

        # Fallback for sheets where OCR merges "Start T & a Finish" into one block.
        cluster_start_x, cluster_finish_x = cluster_time_columns(detections, employee_names)

        employee_labels: list[tuple[TextDetection, dict, bool]] = []
        for item in detections:
            if not item.boundingBox:
                continue
            employee, fuzzy_match = match_employee_name(item.text, matches)
            if employee:
                employee_labels.append((item, employee, fuzzy_match))
        employee_labels.sort(key=lambda entry: detection_y(entry[0]))

        parsed: list[DailyRow] = []
        for row_index, (item, employee, fuzzy_match) in enumerate(employee_labels):
            # A cell must be close to this label *and* closer to it than to any
            # other detected employee label. This prevents a blank row from
            # borrowing the next row's times while retaining enough tolerance
            # for tilted and high-resolution phone photos.
            row = [
                candidate
                for candidate in detections
                if candidate.boundingBox
                and abs(detection_y(candidate) - detection_y(item)) <= 28 * scale
                and min(
                    employee_labels,
                    key=lambda entry: abs(detection_y(candidate) - detection_y(entry[0])),
                )[0] is item
            ]
            start = column_cell(row, "start")
            finish = column_cell(row, "finish")
            break_value = column_cell(row, "break")
            # If header positions failed to locate the times, fall back to clustering.
            if (header_x["start"] is None or header_x["finish"] is None) and cluster_start_x is not None and cluster_finish_x is not None:
                fallback_start, fallback_finish = assign_time_by_cluster(row, cluster_start_x, cluster_finish_x)
                if header_x["start"] is None:
                    start = fallback_start
                if header_x["finish"] is None:
                    finish = fallback_finish
            # Do not repeat the employee label when a column cell was not detected.
            start = start if start and start.rawValue != item.text else None
            finish = finish if finish and finish.rawValue != item.text else None
            break_value = break_value if break_value and break_value.rawValue != item.text else None
            if break_value and break_value.rawValue:
                raw_break = break_value.rawValue.strip().lower()
                if raw_break in {"no", "0", "nil", "none"}:
                    break_value.minutes = 0
                else:
                    duration = re.fullmatch(r"(\d{1,3})\s*(?:min(?:ute)?s?|m)?", raw_break)
                    if duration:
                        break_value.minutes = int(duration[1])
            reasons = ["OCR values require review before counting."]
            if fuzzy_match:
                reasons.append("Employee name was matched approximately from OCR text.")
            if not start or not finish:
                reasons.append("Required row field could not be read confidently.")
            parsed.append(DailyRow.model_validate({
                "rowIndex": row_index,
                "rawEmployeeName": item.text,
                "matchedEmployeeId": employee.get("id"),
                "matchedEmployeeName": employee.get("displayName"),
                "employeeMatchConfidence": item.confidence,
                "employeeBoundingBox": item.boundingBox,
                "start": start,
                "finish": finish,
                "break": break_value,
                "reviewRequired": True,
                "reviewReasons": reasons,
            }))
        return parsed

    parsed: list[DailyRow] = []
    for index, row in enumerate(group_rows(detections)):
        cols = group_columns(row)
        employee = cols[0].text if len(cols) > 0 else None
        start = ExtractedValue(rawValue=cols[1].text, confidence=cols[1].confidence, boundingBox=cols[1].boundingBox) if len(cols) > 1 else None
        finish = ExtractedValue(rawValue=cols[2].text, confidence=cols[2].confidence, boundingBox=cols[2].boundingBox) if len(cols) > 2 else None
        break_value = ExtractedValue(rawValue=cols[3].text, confidence=cols[3].confidence, boundingBox=cols[3].boundingBox) if len(cols) > 3 else None
        reasons = []
        if not employee or not start or not finish:
            reasons.append("Required row field could not be read confidently.")
        parsed.append(DailyRow.model_validate({"rowIndex": index, "rawEmployeeName": employee, "start": start, "finish": finish, "break": break_value, "reviewRequired": True, "reviewReasons": reasons + ["OCR proposals require review before counting."]}))
    return parsed


def parse_roster_rows(detections: list[TextDetection], known_employees: list[dict], week_starting: str, close_times: dict[str, str]) -> list[DailyRow]:
    """Read a weekly roster grid; every proposal remains review-required."""
    scale = detection_scale(detections)
    day_names = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    day_prefixes = {day[:3]: index for index, day in enumerate(day_names)}
    day_columns: list[tuple[int, float]] = []
    for item in detections:
        if not item.boundingBox:
            continue
        text = normalise_name(item.text)
        for prefix, index in day_prefixes.items():
            if text.startswith(prefix):
                day_columns.append((index, detection_x(item)))
                break
    day_columns = list(dict(day_columns).items())
    # Recover missing labels only when several weekday anchors establish a
    # consistent seven-column grid. A partly unreadable header must not silently
    # turn into a successful extraction containing zero rows.
    inferred_days: set[int] = set()
    if 4 <= len(day_columns) < 7:
        anchors = sorted(day_columns)
        gaps = [(x2 - x1) / (i2 - i1) for n, (i1, x1) in enumerate(anchors) for i2, x2 in anchors[n + 1:]]
        gap = median(gaps)
        origin = median(x - index * gap for index, x in anchors)
        if gap > 0 and all(abs(x - (origin + index * gap)) <= gap * 0.25 for index, x in anchors):
            inferred_days = set(range(7)) - set(dict(anchors))
            day_columns = [(index, dict(anchors).get(index, origin + index * gap)) for index in range(7)]
    if len(day_columns) < 7:
        return []
    day_columns.sort()
    employee_matches: dict[str, dict] = {}
    for employee in known_employees:
        for name in [employee.get("displayName", ""), *employee.get("aliases", [])]:
            if name:
                employee_matches[normalise_name(name)] = employee
    start_of_week = __import__("datetime").date.fromisoformat(week_starting)
    rows: list[DailyRow] = []
    name_column_right = day_columns[0][1] - (day_columns[1][1] - day_columns[0][1]) / 2
    for label in detections:
        if not label.boundingBox:
            continue
        employee, fuzzy = match_employee_name(label.text, employee_matches)
        if not employee:
            # Preserve plausible printed names in the name column even when
            # they are absent from the actual-sheet employee registry. Their
            # identity remains null and must be resolved before importing hours.
            name = normalise_name(label.text)
            if detection_x(label) >= name_column_right or len(name) < 3 or re.search(r"\d", label.text) or name in {"name", "staff", "employee", "start", "finish"}:
                continue
            employee = {}
        row_cells = [item for item in detections if item.boundingBox and abs(detection_y(item) - detection_y(label)) <= 22 * scale and detection_x(item) > detection_x(label) + 20 * scale]
        for day_index, column_x in day_columns:
            next_x = next((x for next_index, x in day_columns if next_index == day_index + 1), column_x + 160 * scale)
            previous_x = next((x for previous_index, x in reversed(day_columns) if previous_index == day_index - 1), column_x - 160)
            left = (previous_x + column_x) / 2
            right = (column_x + next_x) / 2
            cells = sorted([item for item in row_cells if left <= detection_x(item) < right], key=detection_x)
            raw = " ".join(item.text for item in cells).strip()
            parse_raw = raw.translate(str.maketrans({"−": "-", "—": "-", "–": "-"}))
            # OCR sometimes drops the decimal separator in a start time. Keep
            # the original cell and make this a review-required interpretation.
            parse_raw = re.sub(r"(?<!\d)([1-9])([0-5]\d)(?=\s*-)", r"\1.\2", parse_raw)
            normalised_raw = normalise_name(raw)
            if not raw or normalised_raw in {"off", "holiday", "hol", "cleaning"}:
                continue
            assignment_type = "standby" if "sb" in normalised_raw else "office" if normalised_raw.startswith("on") else "stock" if normalised_raw == "stock" else None
            if assignment_type and not re.search(r"\d", raw):
                rows.append(DailyRow.model_validate({
                    "rowIndex": len(rows),
                    "date": str(start_of_week + __import__("datetime").timedelta(days=day_index)),
                    "rawEmployeeName": label.text,
                    "rawRosterCell": raw,
                    "matchedEmployeeId": employee.get("id"),
                    "matchedEmployeeName": employee.get("displayName"),
                    "employeeMatchConfidence": label.confidence,
                    "assignmentType": assignment_type,
                    "start": None,
                    "finish": None,
                    "break": None,
                    "reviewRequired": True,
                    "reviewReasons": [
                        "Marked SB: standby/on-call assignment." if assignment_type == "standby" else "Marked On: manager/office work requires manual time entry." if assignment_type == "office" else "Marked stock: enter its scheduled time manually before creating an estimate.",
                        *(["Weekday column inferred from the regular roster grid; confirm its date."] if day_index in inferred_days else [])
                    ]
                }))
                continue
            # Roster cells abbreviate whole-hour times (for example, "3 - close"
            # means 15:00 to close) and may contain two shifts separated by a slash.
            matches = re.findall(r"(\d{1,2}(?:[:.]\d{2})?)\s*-\s*(\d{1,2}(?:[:.]\d{2})?|cl(?:ose)?)", parse_raw, re.IGNORECASE)
            if not matches:
                # Faint printed dashes are often dropped by OCR. Within one grid
                # cell, two time tokens still form a review-required shift.
                tokens = re.findall(r"\d{1,2}(?:[:.]\d{2})?|cl(?:ose)?", parse_raw, re.IGNORECASE)
                if len(tokens) == 2:
                    matches = [(tokens[0], tokens[1])]
            if not matches and (re.search(r"\d", raw) or "cl" in normalised_raw):
                rows.append(DailyRow.model_validate({
                    "rowIndex": len(rows),
                    "date": str(start_of_week + __import__("datetime").timedelta(days=day_index)),
                    "rawEmployeeName": label.text,
                    "rawRosterCell": raw,
                    "matchedEmployeeId": employee.get("id"),
                    "matchedEmployeeName": employee.get("displayName"),
                    "start": None,
                    "finish": None,
                    "break": None,
                    "reviewRequired": True,
                    "reviewReasons": ["Incomplete roster cell: start or finish unreadable. Preserve raw text and request manual transcription; no duration inferred."]
                }))
                continue
            for start_raw, finish_raw in matches:
                close = finish_raw.lower().startswith("cl")

                def clock(value: str, is_start: bool = False) -> str | None:
                    value = value.replace(".", ":")
                    parts = value.split(":", 1)
                    hour = int(parts[0])
                    minute = int(parts[1]) if len(parts) == 2 else 0
                    if hour > 23 or minute > 59:
                        return None
                    # A leading zero or a clock hour >= 13 explicitly identifies
                    # 24-hour notation. Never reinterpret 07:30 as 19:30.
                    explicit = (len(parts) == 2 and len(parts[0]) == 2 and parts[0].startswith("0")) or hour >= 13
                    morning_start = is_start and not close and 7 <= hour <= 11
                    if not explicit and not morning_start and 1 <= hour <= 7:
                        hour += 12
                    return f"{hour:02d}:{minute:02d}"

                start = clock(start_raw, is_start=True)
                finish = close_times.get(day_names[day_index]) if close else clock(finish_raw)
                if not start or (not close and not finish):
                    continue
                finish_explicit = bool(re.match(r"^0\d[:.]", finish_raw)) or (not close and int(re.split(r"[:.]", finish_raw)[0]) >= 13)
                if not close and not finish_explicit and finish and finish <= start:
                    finish_hour, finish_minute = map(int, finish.split(":"))
                    # A bare morning finish such as "2 - 9" is an afternoon/evening
                    # shift, not an overnight shift from 14:00 to 09:00. A finish
                    # this rule already moved to PM ("3 - 1" is 15:00 to 01:00)
                    # runs past midnight instead; moving it again would produce an
                    # impossible hour such as 25:00 and silently drop the shift.
                    finish_hour = finish_hour - 12 if finish_hour >= 13 else (finish_hour + 12) % 24
                    finish = f"{finish_hour:02d}:{finish_minute:02d}"
                # A 7.30–8 cell could mean 08:00 or 20:00. Do not publish
                # an implausibly short morning shift as though AM/PM were known.
                start_minutes = int(start[:2]) * 60 + int(start[3:])
                finish_minutes = int(finish[:2]) * 60 + int(finish[3:]) if finish else None
                ambiguous_finish = not close and not finish_explicit and finish_minutes is not None and start_minutes < 12 * 60 and 0 < finish_minutes - start_minutes <= 120
                alternatives = [finish, f"{int(finish[:2]) + 12:02d}:{finish[3:]}"] if ambiguous_finish else []
                reasons = ["Roster OCR proposal requires review before it is treated as an estimate. Break is not printed and remains unknown until review."]
                if ambiguous_finish:
                    reasons.append("Finish AM/PM is ambiguous; no finish or duration inferred. Alternatives: " + ", ".join(alternatives) + ".")
                if not employee:
                    reasons.append("Printed employee name is not matched to the employee registry; identity needs review.")
                if day_index in inferred_days:
                    reasons.append("Weekday column inferred from the regular roster grid; confirm its date.")
                reasons.append("Abbreviated times use a proposed AM/PM interpretation; confirm against the roster context.")
                if len(matches) > 1:
                    reasons.append("This is a split shift. The gap between its two roster entries is the unpaid break.")
                if "sb" in normalised_raw:
                    reasons.append("Marked SB: standby/on-call roster assignment.")
                if "tr" in normalised_raw:
                    reasons.append("Marked TR: training roster assignment.")
                if close and not finish:
                    reasons.append("No closing time is configured for this weekday. Transcribe the finish manually; no duration inferred.")
                elif close:
                    reasons.append(f"CLOSE was interpreted using the configured {finish} close time.")
                if finish and finish < start:
                    reasons.append("This shift was read as finishing after midnight.")
                if fuzzy:
                    reasons.append("Employee name was matched approximately from OCR text.")
                rows.append(DailyRow.model_validate({
                    "rowIndex": len(rows),
                    "date": str(start_of_week + __import__("datetime").timedelta(days=day_index)),
                    "rawEmployeeName": label.text,
                    "rawRosterCell": raw,
                    "matchedEmployeeId": employee.get("id"),
                    "matchedEmployeeName": employee.get("displayName"),
                    "employeeMatchConfidence": label.confidence,
                    "start": {"rawValue": start_raw, "normalisedValue": start, "confidence": label.confidence},
                    "finish": {"rawValue": finish_raw.upper() if close else finish_raw, "normalisedValue": None if ambiguous_finish else finish, "alternativeInterpretations": alternatives, "confidence": label.confidence},
                    "break": None,
                    "reviewRequired": True,
                    "reviewReasons": reasons,
                }))
    return rows
