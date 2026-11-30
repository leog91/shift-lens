"use client";

import { useEffect, useRef, useState } from "react";
import type { ShiftExtraction } from "@/domain/reconciliation";
import { documentUrl } from "@/lib/document-url";

export function ReviewSourceImage({ path, employeeName, extraction, zoomable = false }: {
  path: string; employeeName: string; extraction?: ShiftExtraction | null; zoomable?: boolean;
}) {
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(100);
  const imageRef = useRef<HTMLImageElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const image = imageRef.current;
      if (image?.complete && image.naturalWidth) setImageSize({ width: image.naturalWidth, height: image.naturalHeight });
    });
    return () => cancelAnimationFrame(frame);
  }, [path]);

  const boxes = Object.entries(extraction?.coordinates ?? {}).filter(([, box]) => box && imageSize &&
    extraction?.imageWidth === imageSize.width && extraction?.imageHeight === imageSize.height &&
    box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0 &&
    box.x + box.width <= imageSize.width && box.y + box.height <= imageSize.height);
  const firstBox = boxes[0]?.[1];
  useEffect(() => {
    const container = viewport.current;
    const image = imageRef.current;
    if (!zoomable || !container || !image || !imageSize || !firstBox) return;
    container.scrollTop = image.clientHeight * (firstBox.y + firstBox.height / 2) / imageSize.height - container.clientHeight / 2;
    container.scrollLeft = image.clientWidth * (firstBox.x + firstBox.width / 2) / imageSize.width - container.clientWidth / 2;
  }, [firstBox, imageSize, zoom, zoomable]);

  return <div className="space-y-2">
    <p className="text-xs text-stone-600">{boxes.length ? "Highlighted OCR source cells — verify against the paper." : "Full sheet — no reliable source coordinates."}</p>
    {zoomable ? <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <label className="flex items-center gap-2">Zoom <input type="range" min={100} max={300} step={25} value={zoom} onChange={event => setZoom(Number(event.target.value))} /> {zoom}%</label>
      <a className="underline" href={documentUrl(path)} target="_blank" rel="noreferrer">Open full image</a>
    </div> : null}
    <div ref={viewport} className={zoomable ? "max-h-[65vh] overflow-auto rounded border bg-stone-100" : undefined}
      tabIndex={zoomable ? 0 : undefined} aria-label={zoomable ? "Scrollable source sheet" : undefined} role={zoomable ? "region" : undefined}>
      <div className="relative" style={{ width: `${zoom}%` }} role="img" aria-label={`Magnified source row for ${employeeName}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={imageRef} alt="" className="block h-auto w-full" src={documentUrl(path)} onLoad={event => setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        {imageSize ? boxes.map(([field, box]) => box ? <span key={field} data-source-field={field} aria-hidden="true"
          className="pointer-events-none absolute border-2 border-blue-600 bg-blue-100/20"
          style={{ left: `${box.x / imageSize.width * 100}%`, top: `${box.y / imageSize.height * 100}%`, width: `${box.width / imageSize.width * 100}%`, height: `${box.height / imageSize.height * 100}%` }} /> : null) : null}
      </div>
    </div>
  </div>;
}
