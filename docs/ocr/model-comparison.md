# GPU document model comparison

[OCR index](README.md) · [CPU/GPU baseline and chart](benchmark-results.md) · [Benchmark guide](benchmarking.md)

This comparison asks whether a model can preserve the employee, start, finish, and break cells of a daily sheet. Table recovery and exact fields are more important than plausible-looking text.

| Candidate | Why test it | GPU runtime chosen for the trial |
|---|---|---|
| PP‑OCRv6, original colour | Existing coordinate-based control with unchanged weights. | PaddlePaddle 3.3.1 / CUDA 12.6 |
| [PP‑StructureV3](https://www.paddleocr.ai/main/en/version3.x/pipeline_usage/PP-StructureV3.html) | Native layout and table reconstruction rather than inferring columns from OCR boxes. | Same Paddle family, separate virtualenv with OCR extras |
| [Granite‑Docling 258M](https://huggingface.co/ibm-granite/granite-docling-258M) | Small VLM with explicit document and table tokens; tests whether a light model can preserve cell structure. | Transformers / PyTorch CUDA, DocTags converted to HTML with `docling-core` |
| [HunyuanOCR](https://huggingface.co/tencent/HunyuanOCR) | Dedicated document parsing from a roughly 1B model; uses the upstream document prompt with HTML tables. | Transformers / PyTorch CUDA in an isolated dependency overlay |
| [DeepSeek‑OCR‑2](https://huggingface.co/deepseek-ai/DeepSeek-OCR-2) | Grounded Markdown OCR; tests text recognition separately from row and column recovery. | Pinned upstream Transformers API with CUDA and FlashAttention |
| [dots.ocr](https://huggingface.co/rednote-hilab/dots.ocr) | Returns layout categories, boxes, and HTML tables in one response. | Transformers / PyTorch CUDA and FlashAttention; pinned model code |

### How to read the comparison

- **Accuracy vs confirmed-record agreement:** the fictional fixture has source-known values. Historical records are a separate operational comparison and may contain corrections or decisions not written on the paper.
- **Precision:** *row precision* means the share of proposed names that match a source row. *Numerical precision* means the inference data type, such as BF16. The report lists them separately.
- **Time:** engine initialization, first inference, and median warmed per-sheet latency are recorded separately. Model downloads are excluded. Rows are normalized into the same daily-sheet contract; missing coordinates and confidence remain unavailable.
- **Hardware:** peak process RSS measures worker memory. Device-wide VRAM includes Windows and desktop allocations; where PyTorch reports its own allocator peak, that is shown separately.
- **Privacy and comparability:** timed workers run one candidate at a time. Pinned upstream weights are downloaded before inference. Workers run on the same local source bytes in a network-isolated namespace. Raw outputs and reports for historical sheets are local only.

The local report is **`reports/ocr-benchmarks/layout-model-comparison.md`**. The [benchmark guide](benchmarking.md) explains the common datasets and scoring rules.

## Fictional-sheet comparison chart

![Exact field counts and warm latency on the fictional OCR fixture](layout-comparison.svg)

| Configuration | Exact known clock and break fields | Row precision | Row recall | Median warm seconds per fictional sheet |
|---|---:|---:|---:|---:|
| PP‑OCRv6, original colour | 9/20 | 42.9% | 42.9% | 0.13 |
| PP‑StructureV3 | 13/20 | 71.4% | 71.4% | 0.44 |
| Granite‑Docling 258M | 14/20 | 83.3% | 71.4% | 20.01 |
| HunyuanOCR 1.5 | 20/20 | 100% | 100% | 3.39 |
| DeepSeek‑OCR‑2 | 20/20 | 100% | 100% | 5.67 |
| dots.ocr | 0/20 | — | 0% | 3.93 |

The chart uses the three public fictional sheets only. HunyuanOCR and DeepSeek‑OCR‑2 returned all 20 known fields on these printed fixtures. In the tested dots.ocr run, the model found a table box on each fictional sheet but returned no table cell text, so row precision is undefined. A detected table region is not the same as a reconstructed table. All five candidates also completed the local real-sheet trial, whose results remain in the private report; the fictional scores are not a handwriting-accuracy estimate.

## Recommended approach

- **Keep PaddleOCR on GPU for everyday use.** The same-weight CPU and GPU replay produced identical normalized proposals on the tested real week. That validates parity for that run; it does not prove the proposals were accurate. Keep human review. Treat original colour as a separate preprocessing choice, since it can change what OCR reads.
- **Keep the alternatives in benchmarking for now.** The GLM-OCR HTML prompt improved agreement on the first week but did not reduce estimated edits on the held-out week. HunyuanOCR is a useful candidate for a second read because it recovered more complete shifts in the local comparison; it still needs held-out testing against independently transcribed paper. The benchmark did not use any experimental model to confirm shifts in the live workflow.
- **Try a targeted second read before switching the whole pipeline.** Use PaddleOCR for the first pass, then try HunyuanOCR or GLM-OCR on cropped rows or cells when fields are missing, ambiguous, or assigned to an uncertain employee. Show the proposed change beside the original. Leave unreadable values unknown, and keep a blank break distinct from an explicit zero.
- **Decide on accuracy and review effort first.** Independently transcribe sheets from at least two weeks and hold one week out of tuning. Compare employee and column associations, exact start/finish/break values, missing and extra rows, and actual reviewer corrections. Check work-minute differences separately. Prefer a slower model if it consistently reduces review work without adding plausible but wrong values; use latency as a tiebreaker.

## Reproduce the model runtimes

The WSL2 host used Windows NVIDIA driver 621.40 and an RTX 4070 (compute capability 8.9, 12,282 MiB VRAM). The baseline virtualenv was left intact. For PP‑StructureV3, use a separate copy of the [Paddle GPU benchmark environment](local-gpu-setup.md) and add `paddlex[ocr]==3.7.2`. Initialize the pipeline on a fictional image with networking available to fetch its public detector and table weights; use an offline worker for the measured runs. Seal, chart, formula and orientation models were kept out of the selected pipeline configuration because they are unnecessary for daily sheets.

For the Torch candidates, use a separate Python 3.12 environment. The common runtime is `torch==2.7.0` and `torchvision==0.22.0` from the official [CUDA 12.8 wheel index](https://download.pytorch.org/whl/cu128). Use `transformers==4.57.6` and `docling-core==2.48.4` for Granite; isolate different Transformers pins in a separate environment or a `pip --target` overlay:

| Candidate | Transformers | Attention | Public checkpoint revision | Weight files |
|---|---:|---|---|---:|
| Granite‑Docling | 4.57.6 | SDPA | `cfc93c2fafd4b19bc7ea2f4206d4579d0ab9de6a` | 0.52 GB |
| HunyuanOCR 1.5 | 5.15.1 | SDPA | `47644ecc4fc854efa4f505155158831f36773ee4` | 2.24 GB |
| DeepSeek‑OCR‑2 | 4.46.3 (`tokenizers==0.20.3`) | FlashAttention | `aaa02f3811945a91062062994c5c4a3f4c0af2b0` | 6.78 GB |
| dots.ocr | 4.51.3 compatibility overlay; 4.57.6 was rejected during setup | FlashAttention | `c0111ce6bc07803dbc267932ffef0ae3a51dc951` | 6.08 GB |

These are decimal GB for weights only. The CUDA libraries, preprocessing, activations and generation cache add disk and GPU memory. Install the [FlashAttention 2.8.3 release wheel](https://github.com/Dao-AILab/flash-attention/releases/tag/v2.8.3) matching the Torch 2.7, Python 3.12 and C++ ABI build. Check the ABI with `python -c 'import torch; print(torch.compiled_with_cxx11_abi())'`. The simpler SDPA path avoids that dependency for Granite and Hunyuan. The remaining support packages include `pydantic`, `accelerate`, `einops`, `addict`, `easydict`, and Pillow.

Download a pinned snapshot to a dedicated local directory, for example with `hf download MODEL_ID --revision REVISION --local-dir WEIGHTS_DIR`. The benchmark reads `WEIGHTS_DIR/source.json` with `{"repository":"MODEL_ID","revision":"REVISION"}`. Use the exact source model and pin in the table; for repositories with auxiliary checkpoints, only the base model's top-level weights are used. DeepSeek and dots use upstream custom model code inside the offline inference namespace. Check the upstream model terms before considering redistribution or deployment.
