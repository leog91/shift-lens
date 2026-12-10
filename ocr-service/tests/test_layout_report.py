from xml.etree import ElementTree

from benchmark.layout_report import PUBLIC_ID, public_chart


def test_public_chart_uses_only_fictional_layout_metrics():
    chart = public_chart({
        "granite": {"byDataset": {
            PUBLIC_ID: {"medianWarmSeconds": 2.5, "fields": {"start": (4, 6), "finish": (6, 7), "breakMinutes": (5, 7)}},
            "local-dataset": {"medianWarmSeconds": 42.39, "privateName": "Private source label"},
        }}
    })
    ElementTree.fromstring(chart)
    assert "2.50 s" in chart
    assert "15/20" in chart
    assert "42.39" not in chart
    assert "Private source label" not in chart
