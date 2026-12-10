# OCR and GPU benchmarking

[Documentation index](../README.md) · [Main README](../../README.md#ocr-benchmarks-and-charts)

| Start here | What you’ll find |
|---|---|
| [Model comparison and charts](model-comparison.md) | Candidates, architectural reasons for testing them, field accuracy, timings, and resource use. |
| [CPU/GPU baseline](benchmark-results.md) | Same-model speed comparison and chart, original CPU baseline, and prior experiments. |
| [Benchmark guide](benchmarking.md) | Reproduce runs, prepare a source-reviewed snapshot, and interpret accuracy and timing. |
| [Provider settings](providers.md) | What is selectable in ShiftLens, model IDs, preprocessing choices, provenance, and PDF checkpoints. |
| [WSL2 GPU setup](local-gpu-setup.md) | Separate virtualenv, CUDA-enabled Paddle, and how to verify GPU inference. |
| [Architecture](architecture.md) | Where OCR, paper review, data storage, and deterministic calculations meet. |

### Real-document reports

From the local repository, open these Markdown files in preview mode. They are intentionally absent from GitHub:

| File in `reports/ocr-benchmarks/` | Contents |
|---|---|
| `layout-model-comparison.md` | Side-by-side model trials, field scores, real-sheet agreement, latency, and GPU/RAM usage. |
| `week-2026-W49-comparison.md` | Old CPU vs new GPU parity, Paddle vs GLM, and the held-out GLM check. |

The generated charts sit beside the reports, along with separate ignored run directories. Never publish source photos or raw outputs with the docs.
