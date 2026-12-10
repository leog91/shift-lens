import pytest

from benchmark.ollama_table import normalize


@pytest.mark.parametrize("table", [
    """<table><tr><th>Name</th><th>Start</th><th>T&amp;A</th><th>Finish</th><th>Break</th></tr>
       <tr><td>Fictional Example</td><td>9:00</td><td>18:30</td><td>17:30</td><td></td></tr></table>""",
    """| Name | Start | T&A | Finish | Break |
       | --- | --- | --- | --- | --- |
       | Fictional Example | 9:00 | 18:30 | 17:30 | |""",
])
def test_table_cells_keep_their_associations_without_invented_confidence(table):
    rows, warnings = normalize(table, [{"id": "person", "displayName": "Fictional Example", "aliases": []}])
    assert not warnings
    assert len(rows) == 1
    row = rows[0]
    assert row["matchedEmployeeId"] == "person"
    assert row["start"]["rawValue"] == "9:00"
    assert row["start"]["normalisedValue"] == "09:00"
    assert row["finish"]["normalisedValue"] == "17:30"
    assert row["break"] is None
    assert row["start"]["confidence"] is None
    assert row["start"]["boundingBox"] is None
    assert row["reviewRequired"]


@pytest.mark.parametrize("unsupported", [
    "Name Start Finish Break\nFictional Example 9:00 17:30",
    """<table><tr><th>Name</th><th>Start</th><th>Finish</th><th>Break</th></tr>
       <tr><td>Fictional Example</td><td colspan="3">9:00</td></tr></table>""",
])
def test_ambiguous_cell_positions_return_no_proposals(unsupported):
    rows, warnings = normalize(unsupported, [])
    assert rows == []
    assert warnings
