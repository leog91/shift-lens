"use client";

import { useState } from "react";
import { formatDuration, type PayrollInput } from "@/domain/reconciliation";
import type { BusinessWorkflow } from "@/lib/business-workflow";

interface Employee {
  id: string;
  displayName: string;
}

type Draft = { ordinaryPaidMinutes: string; sundayPaidMinutes: string; otherPaidMinutes: string; displayedTotalPaidMinutes: string };
const breakdownFields = {
  ordinaryPaidMinutes: "Ordinary minutes",
  sundayPaidMinutes: "Sunday minutes",
  otherPaidMinutes: "Other minutes"
} as const;
const breakdownKeys = Object.keys(breakdownFields) as Array<keyof typeof breakdownFields>;

function draftFor(entry: PayrollInput | undefined): Draft {
  return {
    ordinaryPaidMinutes: String(entry?.ordinaryPaidMinutes ?? 0),
    sundayPaidMinutes: String(entry?.sundayPaidMinutes ?? 0),
    otherPaidMinutes: String(entry?.otherPaidMinutes ?? 0),
    displayedTotalPaidMinutes: entry?.displayedTotalPaidMinutes == null ? "" : String(entry.displayedTotalPaidMinutes)
  };
}

type PayrollEntry = PayrollInput & { verified?: boolean };

export function PayrollEntriesClient({ weekId, employees, payroll, readOnly, defaultFormat }: { weekId: string; employees: Employee[]; payroll: PayrollEntry[]; readOnly: boolean; defaultFormat: BusinessWorkflow["paidHoursFormat"] }) {
  const [entries, setEntries] = useState(() => new Map(payroll.map((entry) => [entry.employeeId, entry])));
  const [drafts, setDrafts] = useState(() => new Map(employees.map((employee) => [employee.id, draftFor(entries.get(employee.id))])));
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [verified, setVerified] = useState(() => new Map(payroll.map(entry => [entry.employeeId, entry.verified === true])));
  const people = employees.filter((employee) => employee.id);

  function isTotalOnly(employeeId: string) {
    const entry = entries.get(employeeId);
    return entry ? entry.ordinaryPaidMinutes === null : defaultFormat === "total-only";
  }

  function updateDraft(employeeId: string, field: keyof Draft, value: string) {
    setDrafts((current) => new Map(current).set(employeeId, { ...current.get(employeeId)!, [field]: value }));
    setVerified(current => new Map(current).set(employeeId, false));
  }

  async function save(employee: Employee) {
    const draft = drafts.get(employee.id)!;
    const totalOnly = isTotalOnly(employee.id);
    const total = draft.displayedTotalPaidMinutes;
    if (!totalOnly && breakdownKeys.some(field => !/^\d+$/.test(draft[field]))) {
      setMessages((current) => ({ ...current, [employee.id]: "Paid minutes must be non-negative whole numbers." }));
      return;
    }
    if ((totalOnly || total !== "") && !/^\d+$/.test(total)) {
      setMessages((current) => ({ ...current, [employee.id]: "Enter a total in non-negative whole minutes." }));
      return;
    }
    setSaving(employee.id);
    setMessages((current) => ({ ...current, [employee.id]: "" }));
    try {
      const payload = {
        weekId,
        employeeId: employee.id,
        ...(totalOnly ? {
          ordinaryPaidMinutes: null, sundayPaidMinutes: null, otherPaidMinutes: null,
          displayedTotalPaidMinutes: Number(total)
        } : {
          ordinaryPaidMinutes: Number(draft.ordinaryPaidMinutes),
          sundayPaidMinutes: Number(draft.sundayPaidMinutes),
          otherPaidMinutes: Number(draft.otherPaidMinutes),
          displayedTotalPaidMinutes: total === "" ? null : Number(total)
        }),
        verified: verified.get(employee.id) === true
      };
      const response = await fetch("/api/payroll/upsert", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json() as { ok: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Unable to save payroll entry.");
      setEntries((current) => new Map(current).set(employee.id, { ...payload, employeeName: employee.displayName }));
      setMessages((current) => ({ ...current, [employee.id]: "Saved." }));
    } catch (error) {
      setMessages((current) => ({ ...current, [employee.id]: error instanceof Error ? error.message : "Unable to save payroll entry." }));
    } finally {
      setSaving(null);
    }
  }

  if (people.length === 0) return <div className="empty-state">Add an employee before entering paid hours.</div>;
  return <div className="grid gap-3">{people.map((employee) => {
    const draft = drafts.get(employee.id) ?? draftFor(entries.get(employee.id));
    const entry = entries.get(employee.id);
    const totalOnly = isTotalOnly(employee.id);
    return <section className="rounded border bg-white p-4" key={employee.id}>
      <h2 className="font-semibold">{employee.displayName}</h2>
      {readOnly ? <p className="mt-1 text-sm">{!entry ? "No paid-hours entry." : entry.ordinaryPaidMinutes === null
        ? `Paid total ${formatDuration(entry.displayedTotalPaidMinutes)}`
        : `Ordinary ${formatDuration(entry.ordinaryPaidMinutes)} | Sunday ${formatDuration(entry.sundayPaidMinutes)} | Other ${formatDuration(entry.otherPaidMinutes)} | Displayed total ${entry.displayedTotalPaidMinutes == null ? "—" : formatDuration(entry.displayedTotalPaidMinutes)}`}</p> : <>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {!totalOnly && breakdownKeys.map(field => <label className="grid gap-1 text-sm" key={field}>
            {breakdownFields[field]}
            <input className="rounded border p-2" min="0" onChange={event => updateDraft(employee.id, field, event.target.value)} type="number" value={draft[field]} />
          </label>)}
          <label className="grid gap-1 text-sm">
            {totalOnly ? "Total paid minutes" : "Displayed total minutes (optional)"}
            <input className="rounded border p-2" min="0" onChange={event => updateDraft(employee.id, "displayedTotalPaidMinutes", event.target.value)} type="number" value={draft.displayedTotalPaidMinutes} />
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={verified.get(employee.id) === true} onChange={event => setVerified(current => new Map(current).set(employee.id, event.target.checked))} />I have verified all these paid-hours values. Saving verified data syncs it automatically when configured.</label>
        <button className="mt-3 rounded bg-stone-900 px-3 py-1.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50" disabled={saving !== null} onClick={() => save(employee)} type="button">{saving === employee.id ? "Saving..." : entry ? "Save paid hours" : "Add paid hours"}</button>
        {messages[employee.id] ? <p className="mt-2 text-sm text-stone-700" role="status">{messages[employee.id]}</p> : null}
      </>}
    </section>;
  })}</div>;
}
