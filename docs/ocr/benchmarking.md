# Local OCR benchmarking

The CLI calls the same FastAPI pipeline functions in fresh Python processes. Next.js and the operational importer are not needed. Keep datasets, previews and raw results under the ignored `reports/ocr-benchmarks/` directory. Only the fictional source SVG and its expected-data manifest are public.

## Try the fictional fixture

Run from the repository root:

```bash
mkdir -p reports/ocr-benchmarks/sample
cp ocr-service/benchmark/sample/dataset.json reports/ocr-benchmarks/sample/
node --input-type=module -e 'import sharp from "sharp"; await sharp("public/demo/daily-sheet-monday.svg").png().toFile("reports/ocr-benchmarks/sample/daily-sheet-monday.png")'

PYTHONPATH=ocr-service ocr-service/.venv/bin/python -m benchmark.run \
  --dataset reports/ocr-benchmarks/sample/dataset.json --output sample-cpu \
  --model legacy --model pp-ocrv5-english --model pp-ocrv6-medium \
  --device cpu --repetitions 3 --warmups 0
```

The first call measures cold initialization and first extraction. Additional warm-ups are excluded; warm repetitions are recorded separately. Use the same command with `--resume` to finish an interrupted run. Completed samples (including errors) are retained; use another output name to retry with changed dependencies, source files, settings or code. Use `--device gpu` with the isolated GPU interpreter and a different output name. Also available: `--preprocessing`, `--tag` (repeatable), `--document-type`, and `--subset`. Use `--help` for the options. Preload weights with the app availability probe or a throwaway run to avoid mixing download and cold inference time.

`run.json` describes configuration, dataset checksums, code and environment; `summary.json` and `report.md` compare runs. Per-model files contain stages, dimensions, raw detections and scores where the application returns them, row proposals, errors and examples. Configurations execute sequentially in separate processes. P95 is omitted until there are 20 successful warm samples. RSS covers the worker process and native allocations it reports; it is not incremental model memory. GPU memory is not sampled in the runner. Throughput is based on successful serial warm extraction time, not PDF rendering, HTTP, or database/import latency.

## Use private historical documents

Set `--profile` to the explicit local business directory whose `data/shiftlens.sqlite` and `photo-inbox` you intend to use:

```bash
PYTHONPATH=ocr-service ocr-service/.venv/bin/python -m benchmark.dataset \
  --profile profiles/restaurant-a --output restaurant-a-review-v1 --id restaurant-a --version 1
```

The exporter opens SQLite in read-only and query-only mode, filters to its company, and requires a direct shift-to-daily-sheet link within the same week. It copies in-profile originals (or the retained page render in the case of PDFs), checksums the copies, and marks them **pending**. It reports unlinked rows and unavailable files. It does not initialize, migrate, or publish to the application. For a stable filesystem snapshot, run while no operator is moving or editing original photos.

1. Copy the candidate snapshot to a new version under the ignored directory. Open each copied source, compare the separate `reference-only.json` if helpful, and transcribe the whole page's worked rows independently. Do not copy business clarifications, durations inferred from rosters, or inferred/overridden dates into transcription ground truth.
2. Set `sourceReview` to `complete` for reviewed pages and fill `expectedRows` with `name` as printed, `start` and `finish` as unambiguous `HH:MM`, `breakMinutes` as an explicit duration, and optional `employeeId` if independently associated. Use `null` for unscorable fields. `expectedRows: []` means a reviewed page with no worked rows; `expectedRows: null` means no structured accuracy ground truth. If unsure whether a worked row exists, leave the page pending.
3. Assign `subset: "tune"` or `subset: "evaluation"` and tags such as `handwriting`, `low-light`, `layout-a` or `pdf-page`. Keep similar pages from the same PDF together. Freeze the evaluation folder before tuning. `contextDate` is the application's supplied date, so the daily-sheet benchmark does not score it as OCR.
4. Optionally add an independently checked `transcript` in reading order to enable raw CER/WER. This is separate from row truth. Performance-only runs can include pending candidates; accuracy will be absent.

Roster and payslip images can be listed for latency in manually authored manifests, but their structured metrics are not implemented. Give roster documents a `contextDate` for the week start; benchmark roster context does not include operational close-time settings. PDFs must first be rendered to images; the benchmark does not perform operational publication.

## Metrics

- Raw CER/WER use edit distance after Unicode NFC, case folding and collapsing whitespace; punctuation and digits are preserved. Whole-page reading order matters. Raw text is currently returned for daily sheets only.
- Rows are matched by exact normalized *printed* name, in source order for repeated names. Fuzzy identity cannot rescue a transcription error. A wrong name counts as a missing + unexpected record; a wrong canonical identity on a matched row is a separate association error if an expected ID was supplied. Blank template rows with no recognized cell are excluded. Row precision/recall/F1 describe record matching; exact records and field counts describe cell accuracy. A swapped column is scored as incorrect for each affected field.
- Strict canonical clock and integer-break values are compared exactly. Parser-unresolved or malformed values are counted separately from incorrect values. Unknown expected values are excluded from field denominators and prevent a claim that the entire page is correct. Missing rows contribute missing fields. Name/row corrections and field-level changes are counted from the proposed structured output; a substitution with no match is charged as an insertion plus removal.
- Business impact uses the existing TypeScript `workedMinutes` function through Bun. It reports absolute and signed errors for complete, comparable matched rows, and flags unavailable rows rather than pretending they worked zero minutes. It counts errors in breaks and overnight comparisons. Split-shift aggregation and source date extraction are not scored by this first runner.
