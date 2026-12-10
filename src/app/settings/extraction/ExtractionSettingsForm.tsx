"use client";

import { useActionState } from "react";
import { ocrModels, type OcrConfiguration } from "@/extraction/ocr-config";
import { updateExtractionSettings } from "./actions";

export function ExtractionSettingsForm({ configuration }: { configuration: OcrConfiguration }) {
  const [state, action, pending] = useActionState(updateExtractionSettings, { saved: configuration, selection: configuration, revision: 0 });
  return <form action={action} className="grid gap-4 rounded border bg-white p-4">
    <p>Current default: {ocrModels[state.saved.model]} · {state.saved.device} · {state.saved.preprocessing}</p>
    <p className="text-sm text-stone-600">Provider: local PaddleOCR · Runtime: PaddlePaddle · Method: coordinate-based table reconstruction. Manual entry remains available in review.</p>
    <fieldset key={state.revision} className="grid gap-4" disabled={pending}>
      <label className="grid gap-1">Model
        <select name="model" defaultValue={state.selection.model} className="rounded border p-2">
          {Object.entries(ocrModels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="grid gap-1">Execution device
        <select name="device" defaultValue={state.selection.device} className="rounded border p-2">
          <option value="auto">Automatic</option><option value="cpu">CPU</option><option value="gpu">GPU (requires CUDA-enabled Paddle)</option>
        </select>
      </label>
      <details>
        <summary>Advanced options</summary>
        <label className="mt-2 grid gap-1">Preprocessing
          <select name="preprocessing" defaultValue={state.selection.preprocessing} className="rounded border p-2">
            <option value="document-default">Use the document-type default</option><option value="original">Original colour image</option><option value="enhanced">Enhanced grayscale image</option>
          </select>
        </label>
      </details>
    </fieldset>
    <div className="flex flex-wrap gap-2">
      <button disabled={pending} name="intent" value="save" className="rounded border px-3 py-2">Save default</button>
      <button disabled={pending} name="intent" value="test" className="rounded border px-3 py-2">Test availability</button>
      <button disabled={pending} name="intent" value="reset" className="rounded border px-3 py-2">Restore legacy defaults</button>
    </div>
    <p className="text-sm text-stone-600">Testing initialization may download public model weights. It does not open any documents.</p>
    <p role="status">{pending ? "Working…" : state.message}</p>
  </form>;
}
