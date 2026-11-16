"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { RosterBatchJob } from "@/lib/roster-batch";

export function RosterBatchClient({ initialJob, readOnly, rosters }: {
  initialJob: RosterBatchJob | null; readOnly: boolean;
  rosters: Array<{ documentId: string; weekId: string; weekStarting: string; filename: string; proposals: number }>;
}) {
  const [job, setJob] = useState(initialJob);
  const [driving, setDriving] = useState(false);
  const [message, setMessage] = useState("");
  const active = useRef(false);
  const batchId = job?.id;
  const batchStatus = job?.status;
  useEffect(() => () => { active.current = false; }, []);
  useEffect(() => {
    if (readOnly || driving || !batchId || batchStatus === "complete") return;
    const timer = window.setInterval(() => {
      fetch("/api/roster-estimates/batch").then(response => response.json()).then(result => { if (result.ok) setJob(result.job); }).catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [readOnly, driving, batchStatus, batchId]);
  async function action(action: string) {
    const response = await fetch("/api/roster-estimates/batch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error ?? "Batch request failed.");
    setJob(result.job);
    return result.job as RosterBatchJob;
  }
  async function run(retry = false) {
    active.current = true; setDriving(true); setMessage("Preparing a safety backup and resumable queue…");
    try {
      let current = await action(retry ? "retry" : "start");
      setMessage("");
      while (active.current && current.status !== "complete" && current.status !== "paused") {
        current = await action("step");
        if (current.status === "running") await new Promise(resolve => window.setTimeout(resolve, 3000));
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Batch stopped. Resume to continue."); }
    finally { active.current = false; setDriving(false); }
  }
  async function pause() {
    active.current = false;
    try { await action("pause"); setMessage("Paused. A currently processing image may finish; no next image will start."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Unable to pause."); }
  }
  const items = job?.items;
  const finished = items?.filter(i => ["done", "skipped", "failed"].includes(i.status)).length ?? 0;
  const failures = items?.filter(i => i.status === "failed").length ?? 0;
  return <section className="space-y-4">
    <div className="space-y-3 rounded-lg border bg-white p-4">
      <h2 className="text-xl font-semibold">Resumable roster extraction</h2>
      <p className="text-sm text-stone-600">Processes one image at a time. Already extracted images are skipped; completed checkpoints survive reloads and restarts. Keep this page open while running, or resume later. Nothing is confirmed automatically. An empty read is flagged, not treated as a complete schedule.</p>
      {readOnly ? <p className="text-sm text-amber-900">Batch processing is available only in the local workspace.</p> : <div className="flex flex-wrap gap-2">
        <button className="button-primary" disabled={driving || job?.status === "running"} onClick={() => run()} type="button">{driving ? "Processing…" : job && job.status !== "complete" ? "Resume batch" : "Extract remaining rosters"}</button>
        {job && job.status !== "complete" ? <button className="button-secondary" onClick={pause} type="button">Pause after current image</button> : null}
        {failures > 0 ? <button className="button-secondary" disabled={driving} onClick={() => run(true)} type="button">Retry failed images ({failures})</button> : null}
      </div>}
      {message ? <p role="status" className="text-sm text-amber-900">{message}</p> : null}
      {job ? <div role="status" className="space-y-1 text-sm">
        <p><strong>{finished}/{job.items.length}</strong> images finished · {job.status} · {failures} failed</p>
        <progress aria-label="Roster batch progress" className="w-full" max={job.items.length || 1} value={finished} />
        <p>{job.items.filter(i => i.status === "skipped").length} already extracted / preserved. {job.items.filter(i => i.status === "done").length} processed in this queue.</p>
        <p className="break-all text-xs text-stone-500">Safety backup: {job.backupId}</p>
      </div> : <p className="text-sm">{rosters.length} roster images loaded.</p>}
    </div>
    <div className="overflow-x-auto rounded-lg border bg-white">
      <table className="w-full text-left text-sm"><thead className="bg-stone-100"><tr><th className="p-3">Week</th><th className="p-3">Image</th><th className="p-3">Progress</th><th className="p-3">Proposals</th><th className="p-3">Review notes</th></tr></thead>
        <tbody>{rosters.map(roster => {
          const item = items?.find(i => i.documentId === roster.documentId);
          return <tr key={roster.documentId} className="border-t"><td className="whitespace-nowrap p-3"><Link className="text-blue-800 underline" href={`/weeks/${roster.weekId}/roster`}>{roster.weekStarting}</Link></td><td className="max-w-64 break-all p-3">{roster.filename}</td><td className="p-3">{item?.status ?? (roster.proposals ? "Already has proposals" : "Not processed")}</td><td className="p-3">{item?.proposals ?? roster.proposals}</td><td className="p-3">{item?.error ? <p className="text-red-800">{item.error}</p> : null}{item?.warnings.length ? <details><summary>{item.warnings.length} warnings</summary>{item.warnings.map((warning, i) => <p className="mt-1 text-amber-900" key={i}>{warning}</p>)}</details> : item?.status === "done" ? "Review all proposals" : "—"}</td></tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}
