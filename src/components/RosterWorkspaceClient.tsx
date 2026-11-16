"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import type { LocalWeek } from "@/lib/week-data";
import { documentUrl } from "@/lib/document-url";
import { PlannedShiftComparison } from "./PlannedShiftComparison";
import { RosterEstimatesClient } from "./RosterEstimatesClient";

export function RosterWorkspaceClient({ week, readOnly, employeeFilter, unresolved }: {
  week: LocalWeek; readOnly: boolean; employeeFilter: string; unresolved: Record<string, string[]>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const documents = week.documents.filter(d => d.documentType === "roster");
  const [documentId, setDocumentId] = useState(documents[0]?.id ?? "");
  const [zoom, setZoom] = useState(100);
  const document = documents.find(d => d.id === documentId) ?? documents[0];
  const filtered = {
    ...week,
    shifts: week.shifts.filter(s => !employeeFilter || s.employeeId === employeeFilter),
    rosterEstimates: (week.rosterEstimates ?? []).filter(s => !employeeFilter || s.employeeId === employeeFilter),
    rosterAssignments: (week.rosterAssignments ?? []).filter(s => !employeeFilter || s.employeeId === employeeFilter)
  };
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-white p-3">
      <label className="text-sm font-medium">Show employee
        <select aria-label="Filter planned shifts by employee" className="ml-2 max-w-full rounded border p-2" value={employeeFilter} onChange={event => router.replace(`${pathname}${event.target.value ? `?employee=${encodeURIComponent(event.target.value)}` : ""}`, { scroll: false })}>
          <option value="">All employees</option>{week.employees.map(e => <option key={e.id} value={e.id}>{e.displayName}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-3 text-sm font-medium text-blue-800 underline"><Link href="/rosters">All rosters & batch progress</Link><Link href={`/insights?period=all&requestWeek=${encodeURIComponent(week.id)}`}>WhatsApp request for missing sheets</Link></div>
    </div>
    <PlannedShiftComparison week={filtered} />
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2" data-testid="roster-review-workspace">
      <section className="min-w-0 space-y-3 rounded-lg border bg-white p-3 lg:sticky lg:top-4" aria-label="Roster source image">
        <h2 className="font-semibold">Original weekly roster</h2>
        {documents.length ? <>
          <select aria-label="Roster image to review" className="w-full rounded border p-2 text-sm" value={document?.id ?? ""} onChange={event => { setDocumentId(event.target.value); setZoom(100); }}>
            {documents.map(d => <option key={d.id} value={d.id}>{d.filename}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm">Zoom <input aria-label="Roster image zoom" className="min-w-0 flex-1" type="range" min="100" max="300" step="25" value={zoom} onChange={event => setZoom(Number(event.target.value))} />{zoom}%</label>
          {document ? <>
            <div className="max-h-[72vh] overflow-auto rounded border bg-stone-100"><img alt={document.filename} decoding="async" src={documentUrl(document.path)} style={{ width: `${zoom}%`, maxWidth: "none" }} /></div>
            <details><summary className="cursor-pointer text-sm font-medium">Source notes & missing readings ({document.qualityWarnings.length})</summary><ul className="mt-2 space-y-1 text-sm text-amber-900">{document.qualityWarnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>
            <p className="text-xs text-stone-600">Week of {week.weekStarting}. Roster plans are not actual worked hours. Multiple images may be competing versions; do not count both.</p>
            {!readOnly ? <RosterNameResolver key={document.id} weekId={week.id} documentId={document.id} names={unresolved[document.id] ?? []} employees={week.employees} /> : null}
          </> : null}
        </> : <p className="text-sm text-stone-600">No roster image loaded.</p>}
      </section>
      <div className="min-w-0 max-h-none overflow-auto lg:max-h-[88vh]">
        <RosterEstimatesClient key={document?.id ?? "no-roster"} assignments={filtered.rosterAssignments.filter(s => !document || s.sourceDocument === document.filename)} employees={week.employees} estimates={filtered.rosterEstimates.filter(s => !document || s.sourceDocument === document.filename || s.sourceDocument == null)} readOnly={readOnly} rosterDocuments={document ? [document] : []} weekId={week.id} weekStarting={week.weekStarting} />
      </div>
    </div>
  </div>;
}

function RosterNameResolver({ weekId, documentId, names, employees }: { weekId: string; documentId: string; names: string[]; employees: LocalWeek["employees"] }) {
  return names.length ? <section className="space-y-3 rounded border border-amber-200 bg-amber-50 p-3" aria-label="Unmatched roster names">
    <h3 className="font-semibold">Match printed employee names</h3>
    <p className="text-sm">Choose an existing person or explicitly create a new one. We never infer that a new label is someone who already works here. Linking saves an audited alias, then re-extracts this image without changing actual hours.</p>
    {names.map(name => <NameMatchRow key={name} name={name} weekId={weekId} documentId={documentId} employees={employees} />)}
  </section> : null;
}

function NameMatchRow({ name, weekId, documentId, employees }: { name: string; weekId: string; documentId: string; employees: LocalWeek["employees"] }) {
  const router = useRouter();
  const [selected, setSelected] = useState("");
  const [newName, setNewName] = useState(name);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function resolve() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/roster-estimates/names", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ weekId, documentId, rawName: name, ...(selected === "new" ? { displayName: newName } : { employeeId: selected }) }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Unable to link name.");
      setMessage("Name linked. Re-extracting this image…");
      const extraction = await fetch("/api/roster-estimates/extract", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ weekId, documentId }) });
      const extracted = await extraction.json();
      if (!extraction.ok || !extracted.ok) throw new Error(`Name saved, but extraction failed: ${extracted.error ?? "try extracting again"}`);
      setMessage("Linked and re-extracted. Proposals still need review.");
      router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to link name."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-2 rounded border bg-white p-2 text-sm">
    <p>Printed label: <strong>{name}</strong></p>
    <select aria-label={`Match roster name ${name}`} className="w-full rounded border p-2" value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">Choose identity…</option>{employees.map(e => <option key={e.id} value={e.id}>{e.displayName}</option>)}<option value="new">Create a new employee…</option>
    </select>
    {selected === "new" ? <input aria-label={`New employee name for ${name}`} className="w-full rounded border p-2" value={newName} onChange={event => setNewName(event.target.value)} maxLength={80} /> : null}
    <button className="button-secondary" disabled={busy || !selected || (selected === "new" && !newName.trim())} onClick={resolve} type="button">{busy ? "Linking / extracting…" : "Link name and re-extract"}</button>
    {message ? <p role="status">{message}</p> : null}
  </div>;
}
