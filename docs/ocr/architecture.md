# OCR architecture and baseline

Baseline source: `3515be1`. The working tree was clean at discovery.

- [`DocumentExtractor`](../../src/extraction/providers/types.ts) is the application boundary. The Paddle adapter sends local source paths, known employee labels and document context to FastAPI. Zod validates its responses. The OpenAI adapter is a scaffold (there is no API call); manual entry and review work independently of OCR.
- FastAPI uses Pillow to apply EXIF orientation, OpenCV to equalize and sharpen grayscale images, and quality checks to flag issues. Daily sheets and payslips use the resulting image; rosters pass the original colour image to Paddle. Paddle returns text, recognition scores and boxes. The daily and roster parsers reconstruct rows from coordinates and match employee labels; the payslip parser matches hour labels. Date assignment for ordinary daily-sheet extraction is supplied by the app.
- The PDF CLI renders and retains original PDF/page links using PDFium. It recognizes original page renders, validates date headings with an operator-supplied year, parses the same coordinate detections, and checkpoints each page. The Node importer explicitly publishes proposals. The roster browser batch instead stores job and extraction state in profile SQLite. Its checkpoints represent completed operational work; settings changes do not reopen those documents.
- Each local profile has its own SQLite database and inbox. `local_shifts.source_document_id` can link directly to `local_documents.id`; filenames and employee/date alone are insufficient evidence. Confirmed rows may include business clarifications and corrections. A read-only aggregate check found direct links for some, but not all, confirmed rows, and corrections are common. Use linked values as candidates for source review before treating them as OCR ground truth. Roster and payroll records need their own source-verification rules. Demo data is fictional; hosted verified sync omits original documents.
- Extraction supplies proposals. Review and corrections determine what is confirmed, and integer-minute calculations live in `src/domain/reconciliation`. No model should calculate final hours or replace review.

## Installed baseline

The existing virtualenv runs Python 3.12.3, PaddleOCR **3.7.0**, PaddleX **3.7.2**, and CPU PaddlePaddle **3.3.1**. Initializing the original `PaddleEngine` selected **`PP-OCRv6_medium_det` + `PP-OCRv6_medium_rec`**, despite the presence of older v5 weights on disk. It used the native Paddle static backend, with oneDNN and document/text-line orientation disabled, and defaulted to two CPU inference threads. `paddle.is_compiled_with_cuda()` returned false.

WSL2 sees an RTX 4070 (compute capability 8.9, 12,282 MiB VRAM). `nvidia-smi` reported Windows KMD 621.40 and CUDA UMD 13.5; this establishes driver visibility, not CUDA inference. WSL2 reported 15 GiB usable RAM and 4 GiB swap. The untouched baseline passed 160 TypeScript and 49 Python tests.

## Implementation sequence

1. Keep the legacy constructor and preprocessing defaults. Make the model/device choices explicit and record provenance through the same parser and review workflow.
2. Benchmark the same inference/parsing functions on a committed fictional fixture and on local, source-reviewed profile snapshots. Keep the dataset exporter separate from the application store.
3. Compare CPU and GPU using the same model before trying a different model. Use a separate GPU virtualenv. Evaluate GLM-OCR or PaddleOCR-VL on source-reviewed tables before integrating a layout interpreter; evaluate Qwen after establishing a table baseline.
