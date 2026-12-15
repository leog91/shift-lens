"use client";

import { useRouter } from "next/navigation";
import { dashboardPeriods, dashboardUrl } from "@/lib/hosted/hours";
import type { HoursPeriodView } from "@/lib/hours-explorer";

export function HostedHoursPeriodSelect({ period }: { period: HoursPeriodView }) {
  const router = useRouter();

  return <label className="grid gap-1 text-sm font-semibold">Period
    <select className="rounded border bg-white p-2" name="period" defaultValue={period} onChange={event => {
      const { form, value } = event.currentTarget;
      const employee = form ? String(new FormData(form).get("employee") ?? "") : "";
      router.push(dashboardUrl({ view: "hours", period: value, employee }), { scroll: false });
    }}>
      {dashboardPeriods.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>;
}
