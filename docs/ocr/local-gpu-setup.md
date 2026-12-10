# WSL2 GPU setup

Use the Windows NVIDIA driver and current WSL2 kernel. Do not install a Linux NVIDIA display driver inside WSL. Run `nvidia-smi` inside WSL to check driver visibility and `python3 --version` (the measured runtime uses Python 3.12). The CUDA version printed by `nvidia-smi` is a driver capability, not the CUDA runtime bundled by a wheel.

Keep the current CPU `.venv` intact. From the repository root, an isolated Python 3.12 environment for the Paddle CUDA 12.6 experiment is:

```bash
python3 -m venv "$HOME/.venvs/shiftlens-paddle-cu126"
GPU_PY="$HOME/.venvs/shiftlens-paddle-cu126/bin/python"
export LD_LIBRARY_PATH="/usr/lib/wsl/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
"$GPU_PY" -m pip install -r ocr-service/requirements-benchmark.txt \
  paddlepaddle-gpu==3.3.1 \
  --extra-index-url https://www.paddlepaddle.org.cn/packages/stable/cu126/
"$GPU_PY" -m pip check
"$GPU_PY" -c 'import paddle; print(paddle.__version__, paddle.is_compiled_with_cuda(), paddle.device.cuda.device_count()); paddle.set_device("gpu:0"); print((paddle.ones([2, 2]) @ paddle.ones([2, 2])).place)'
```

For a matched CPU environment, use the same requirements file in a different virtualenv with `paddlepaddle==3.3.1`. Never install both Paddle wheels in the same environment. Model artifacts are stored under `~/.paddlex/official_models` by default; set `PADDLE_PDX_CACHE_HOME` for a separate experiment cache. Initializing a model may download its public weights. Warm the model once before measuring cold inference with cached weights.

To try GPU through the app, stop the OCR companion using port 8001 and start the isolated companion:

```bash
cd ocr-service
PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True "$GPU_PY" -m uvicorn app.main:app \
  --host 127.0.0.1 --port 8001
```

Open **Extraction**, select **GPU** and **Test availability**. For a stronger check run the fictional fixture benchmark with `--device gpu` and inspect `executionDevice: gpu:0`, the GPU-enabled package in provenance and successful OCR output. `nvidia-smi` can show device-wide utilization while inference runs; WSL2 can omit per-process allocations. GPU 0 is relative to `CUDA_VISIBLE_DEVICES`. To use CPU while diagnosing driver or CUDA issues, explicitly select **CPU** or keep running the original service.

If CUDA is visible to Windows but not to Paddle, check that `nvidia-smi` works in WSL, the expected interpreter is used, only the GPU Paddle wheel is installed in its virtualenv, and the wheel's CUDA runtime is compatible with the Windows driver. If Paddle warns that `libcuda.so` cannot be found, add `/usr/lib/wsl/lib` to `LD_LIBRARY_PATH` in the shell that launches the service or benchmark. This resolved the warning on the tested host without changing the driver. If importing OpenCV fails due to system libraries, use your distro's OpenCV shared-library requirements. The pinned benchmark file uses PaddleOCR's `opencv-contrib-python` provider only; installing two OpenCV distributions into the same virtualenv can overwrite the `cv2` module.
