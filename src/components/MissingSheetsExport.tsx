"use client";

import { useState } from "react";

export function MissingSheetsExport({ messages, missingDays }: { messages: string[]; missingDays: number }) {
  const [drafts, setDrafts] = useState(messages);
  const [message, setMessage] = useState("");
  async function copy(index: number) {
    try { await navigator.clipboard.writeText(drafts[index]); setMessage(`Message ${index + 1} copied. Nothing has been sent.`); }
    catch { setMessage("Clipboard unavailable. Select the text and copy it manually."); }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([drafts.join("\n\n")], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "shiftlens-missing-daily-sheets.txt"; link.click();
    URL.revokeObjectURL(url);
  }
  return <section className="space-y-3 rounded-lg border bg-white p-4" aria-labelledby="missing-message-heading">
    <h2 className="text-xl font-semibold" id="missing-message-heading">Missing sheets — WhatsApp text</h2>
    <p className="text-sm text-stone-600">{missingDays} missing dated daily sheets in loaded weeks, through yesterday. This requests actual-hours papers, not rosters or payslips. Unloaded weeks are unknown. Review the dates and remove closed days before sending.</p>
    {!drafts.length ? <p>No missing daily sheets found for this selection.</p> : <>
      <p className="text-sm">Edit before copying. {drafts.length > 1 ? `Split into ${drafts.length} shorter messages.` : ""} No employee names, hours or payroll amounts are included; nothing is sent automatically.</p>
      {drafts.map((draft, index) => <div key={index} className="space-y-2">
        <textarea aria-label={`Missing sheets WhatsApp message ${index + 1}`} className="min-h-48 w-full rounded border p-3 text-sm" value={draft} onChange={event => setDrafts(previous => previous.map((value, i) => i === index ? event.target.value : value))} />
        <button className="button-secondary" onClick={() => copy(index)} type="button">Copy message {index + 1}</button>
      </div>)}
      <button className="button-secondary" onClick={download} type="button">Download text file</button>
    </>}
    {message ? <p role="status" className="text-sm">{message}</p> : null}
  </section>;
}
