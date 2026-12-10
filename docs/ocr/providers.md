# OCR providers and extraction methods

## Application configuration

In a local profile, open **Extraction** (`/settings/extraction`). Choose a Paddle model, device and, under Advanced options, preprocessing. **Test availability** initializes that selection without reading a source document. **Save default** applies to future extractions; **Restore legacy defaults** restores the historical English Paddle defaults, automatic device and per-document preprocessing. The daily-sheet batch captures a configuration at request start (its API accepts an optional `configuration` override). The roster batch stores its configuration with the durable job and retains it across retries and settings changes.

| Model selection | Detection / recognition | Runtime and method |
|---|---|---|
| Legacy (`legacy`) | Installed PaddleOCR `lang="en"` defaults; see actual model names in provenance | Paddle static inference, coordinate reconstruction |
| `pp-ocrv5-english` | `PP-OCRv5_server_det` / `en_PP-OCRv5_mobile_rec` | Same |
| `pp-ocrv6-medium` | `PP-OCRv6_medium_det` / `PP-OCRv6_medium_rec` | Same |

`auto` chooses GPU 0 when a CUDA-enabled Paddle runtime sees it, otherwise CPU. An explicit GPU request fails if it cannot be used. The existing document defaults use enhanced grayscale for daily sheets and payslips, and original colour for rosters and the PDF CLI. The original-image setting still runs the advisory image-quality checks. Neither changing settings nor running the benchmark triggers ingestion. Manual corrections and verification stay in the existing review workflow. OpenAI Vision remains an unimplemented adapter; there is no cloud selector.

Extraction responses retain effective preprocessing, detection and recognition model names, the device, runtime versions and hashes for locally discoverable model artifacts. The app persists these with daily proposals, roster checkpoints and imported PDF proposals. Both the TypeScript and Python request schemas validate the supported model/device combinations. When adding a text detection/recognition pair, update both catalogs, test device availability, and preserve the original parser inputs. A document-aware provider should implement its own normalization to `DailySheetResponse`, `RosterResponse`, or `PayslipResponse`. Do not turn table markup into fabricated geometry or substitute invented confidence scores.

## PDF batch

The existing unchanged command continues to read historical `ocr/page-*.json` checkpoints, including operator date reviews. Historical checkpoints cannot retrospectively identify the model used to generate them. For model-specific runs, first use **Test availability** on the desired model so the weights are already cached, then add, for example:

```text
--configuration '{"model":"pp-ocrv6-medium","device":"cpu","preprocessing":"original"}'
```

The configured batch prints its separate `ocr/<checkpoint-id>/` path. Its identity includes the model, device, cached graphs/weights, package versions, renderer manifest, year, employee context and code. Checkpoints also verify the rendered page bytes before reuse. Repeat the configuration to resume. For separate publication, pass `--apply --checkpoints <checkpoint-id>` to the Node importer; `--apply-script` forwards the ID automatically. To deliberately reparse a previous run after parser changes, pass `--reparse --checkpoints <checkpoint-id>` to the Python batch without `--configuration`. GPU PDF batches use one worker per batch.

## Other local candidates

These are investigation targets, not selectable application providers. Upstream claims are not ShiftLens measurements.

| Candidate | Verified upstream route | Appropriate next experiment |
|---|---|---|
| [PP-OCRv6](https://www.paddleocr.ai/main/en/version3.x/pipeline_usage/OCR.html) | PaddleOCR supports Paddle and, for compatible models, Transformers. PaddleOCR is Apache-2.0. Medium already runs in the installed local pipeline. | Keep parser and model fixed for CPU/GPU comparison; test v5 vs v6 separately. |
| [GLM-OCR](https://github.com/zai-org/GLM-OCR) | Apache-2.0 repository; the [Ollama catalog](https://ollama.com/library/glm-ocr) lists `glm-ocr:q8_0` (~1.8 GB download) and `glm-ocr:bf16` (~2.7 GB). Official prompts include `Text Recognition:` and `Table Recognition:`. | Use local Ollama with `OLLAMA_NO_CLOUD=1`, pull `glm-ocr:q8_0`, and test table output on fictional or approved local examples. Capture `ollama list` digest and `ollama ps` residency/device. Mapping generated tables into ShiftLens requires a validated table normalizer. |
| [PaddleOCR-VL 1.8](https://www.paddleocr.ai/main/en/version3.x/pipeline_usage/PaddleOCR-VL.html) | PaddleOCR **3.8.0** uses `PaddleOCR-VL-1.8-0.9B` and `PP-DocLayoutV4`; upstream documents versioned images, supported inference backends and separate CPU document postprocessing. The [1.8 model card](https://huggingface.co/PaddlePaddle/PaddleOCR-VL-1.8) identifies Apache-2.0 weights. | Try in a new 3.8 environment using the official local pipeline first. Compare native table structure and cell associations before adding a service or enabling GPU production use. |
| [Qwen3-VL](https://github.com/QwenLM/Qwen3-VL) | Apache-2.0 repository; the [Ollama tags](https://ollama.com/library/qwen3-vl/tags) include `qwen3-vl:4b-instruct-q4_K_M` and `qwen3-vl:8b-instruct-q4_K_M`. Upstream states Ollama 0.12.7 or newer. Record the exact digest in experiments. | Start with 4B and a bounded context, then test 8B if VRAM permits. Compare schema-driven extraction, marking unknowns `null` and validating all proposed values. |

Weight storage is not VRAM usage. For Ollama measure actual residency/offload with `ollama ps`; mixed CPU/GPU runs must be reported separately. GLM-OCR has a [benchmark-only table adapter](benchmarking.md#optional-glm-ocr-table-trial). Consider a hybrid approach only if reviewed examples show that interpretation can fix the parser's table errors without introducing new field errors.
