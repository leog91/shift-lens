"use client";

import { useActionState } from "react";
import { rosterWeekdays, type BusinessWorkflow } from "@/lib/business-workflow";
import { saveBusinessWorkflow } from "./actions";

export function BusinessWorkflowForm({ workflow }: { workflow: BusinessWorkflow }) {
  const [state, action, pending] = useActionState(saveBusinessWorkflow, { workflow, message: "" });
  return <form action={action} className="grid gap-4 rounded border bg-white p-4">
    <label className="grid gap-1">
      Paid-hours format for new entries
      <select className="rounded border p-2" defaultValue={state.workflow.paidHoursFormat} name="paidHoursFormat">
        <option value="total-only">Total only</option>
        <option value="breakdown">Ordinary, Sunday and Other</option>
      </select>
    </label>
    <p className="text-sm text-stone-600">Existing entries keep the format they were saved with.</p>
    <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <legend className="mb-2 font-medium">Roster closing times</legend>
      {rosterWeekdays.map(day => <label className="grid gap-1" key={day}>
        <span className="capitalize">{day}</span>
        <input className="rounded border p-2" defaultValue={state.workflow.rosterCloseTimes[day] ?? ""} name={day} type="time" />
      </label>)}
    </fieldset>
    <p className="text-sm text-stone-600">Future roster extractions use these times for CLOSE. Leave a day blank to require manual review. These settings never change actual hours.</p>
    <button className="w-fit rounded border px-3 py-2" disabled={pending}>Save business settings</button>
    <p role="status">{pending ? "Saving…" : state.message}</p>
  </form>;
}
