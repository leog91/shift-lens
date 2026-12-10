# ShiftLens OCR benchmark results

## What was measured

The public smoke test uses one 960 × 1260 rendered fictional sheet, identical pixels for each configuration, with three warm repetitions on WSL2. Measurements started with the public weights cached. See [benchmark commands](benchmarking.md). The pre-change legacy path at `3515be1` took 13.899 s on the first request and 11.926 s median over three subsequent requests; it returned 16 text detections. No private source was scored. A read-only profile export produced source-review candidates and left the operational SQLite checksum unchanged.

| CPU model selection | First extraction | Warm median | Peak worker RSS | CER / WER | Printed-name row F1 | Correct time fields | Correct numeric break fields | Row/field corrections |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Legacy (resolved PP-OCRv6 medium) | 15.901 s | 12.593 s | 1,474 MiB | 0.4% / 2.5% | 0.00 | 0/5 | 0/3 | 6 |
| PP-OCRv5 English | 26.608 s | 21.456 s | 6,680 MiB | 0.4% / 2.5% | 0.67 | 0/5 | 2/3 | 5 |
| Explicit PP-OCRv6 medium | 15.967 s | 14.476 s | 1,461 MiB | 0.4% / 2.5% | 0.00 | 0/5 | 0/3 | 6 |

PaddleOCR 3.7.0 / PaddleX 3.7.2 / PaddlePaddle 3.3.1, two CPU inference threads, enhanced preprocessing. All warm calls returned (0/9 failures), but no full page or fully scored row was correct. No complete extracted shift could be compared in work minutes. P95 is omitted. Legacy and explicit v6 used the same cached weights (~133 MiB of inference artifacts); latency differences between those two executions are not evidence of a model difference. The v5 inference artifacts totaled ~92 MiB.

## What the sample exposed

Raw OCR recognized nearly all the text, but Paddle often joined neighboring name/start cells into one detection. Coordinate parsing then interpreted the combined string as the employee label and left times unresolved. The v5 model recovered more name and break associations for this page, though none of the five scorable clock fields were valid matches. More accurate table reconstruction matters even when CER is already low.

A separate PP-OCRv6 original-colour run returned zero character/word edits on this page and row F1 of 0.33, with 13.032 s median warm CPU latency. No full page was correct. Preprocessing changes can affect the locations/boundaries passed to the parser even when transcription is exact.

## GPU validation

The existing CPU-only runtime correctly rejected an explicit GPU request even though the RTX 4070 was visible to WSL. In a separate environment, PaddlePaddle GPU 3.3.1 with CUDA 12.6 successfully executed a GPU tensor operation and ran extraction on `gpu:0`. Both rows below used that same environment, identical cached PP-OCRv6 medium artifact hashes and enhanced preprocessing:

| Device | First extraction | Model init + metadata | Warm median | Warm recognition median | Peak worker RSS |
|---|---:|---:|---:|---:|---:|
| CPU | 16.184 s | 2.553 s | 12.353 s | 12.336 s | 1,857 MiB |
| RTX 4070 | 3.550 s | 2.897 s | 0.178 s | 0.146 s | 1,845 MiB |

![CPU vs RTX 4070 latency for the same PP-OCRv6 pipeline on the fictional sheet, logarithmic scale](synthetic-cpu-gpu.svg)

Both devices had 0/3 warm failures and the same raw and structured accuracy metrics. The GPU delivered about **69×** lower warm end-to-end latency on this fixture. This is a one-page smoke test on a development machine, not a workflow throughput estimate.

During the GPU run, `nvidia-smi` sampled device-wide memory rising from 2,604 to 4,103 MiB, with up to 43% utilization. That includes other desktop/WSL allocations and is not an isolated per-process VRAM peak. Inference used cached public weights and did not include model downloads, database writes, or operator review.

## GLM-OCR table trial

The [local Ollama trial](benchmarking.md#optional-glm-ocr-table-trial) ran `glm-ocr:q8_0` on the fictional sheet. The native `Table Recognition:` prompt returned all three employee rows and all eight scorable clock and break fields. It preserved the unreadable mark for the remaining clock field. Ollama reported full GPU residency (1.64 GiB). The repeated warm call took 0.448 s; it used the same image as the first call, so prompt caching makes it unsuitable as an uncached throughput estimate.

On photographed sheets the native prompt can return flattened text without explicit cell boundaries. The HTML prompt is a separate configuration; the benchmark preserves flat text but produces no proposals when it cannot identify columns. Source-review evidence is still required before selecting a default. Profile documents, table transcriptions, and their run reports stay local.

## Verdict

Retain the existing default. GPU acceleration made this page substantially faster, without correcting its column associations. A single synthetic printed page cannot establish which model is most accurate on handwritten timesheets, most reliable for tables, or least costly to review. Source-reviewed evaluation pages are needed for workflow-level impact. There is no evidence here for replacing OpenAI Vision, and the repository does not yet execute the OpenAI adapter. Compare GLM-OCR and PaddleOCR-VL on source-reviewed, held-out pages; evaluate Qwen after that.
