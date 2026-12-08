"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { WeekSyncState } from "@/lib/sync/worker";

type Status = { message: string; online?: { origin: string; weeks: Record<string, WeekSyncState> } };
const OnlineSync = createContext<Status["online"]>(undefined);

export function SyncStatus({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>({ message: "Checking verified-data sync…" });
  useEffect(() => {
    const controller = new AbortController();
    const update = async () => {
      try {
        const response = await fetch("/api/sync/status", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Status unavailable");
        setStatus(await response.json() as Status);
      } catch { if (!controller.signal.aborted) setStatus({ message: "Sync status unavailable." }); }
    };
    void update();
    const timer = setInterval(() => void update(), 15_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, []);
  return <OnlineSync.Provider value={status.online}>
    <p role="status" className="border-b bg-stone-50 px-4 py-2 text-center text-sm">{status.message}</p>
    {children}
  </OnlineSync.Provider>;
}

export function WeekSyncStatus({ id }: { id: string }) {
  const online = useContext(OnlineSync);
  const week = online?.weeks[id];
  if (!online || !week) return null;

  const url = new URL("/dashboard", online.origin);
  url.search = new URLSearchParams({ view: "weeks", week: id }).toString();
  const color = week.label === "Synced" ? "bg-green-50 text-green-800"
    : week.label === "Sync failed" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900";
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <span className={`rounded px-2 py-1 font-medium ${color}`} title="Sync status for this week's verified hours">{week.label}</span>
    {week.canOpen ? <a className="font-medium text-blue-800 underline" href={url.href} target="_blank" rel="noreferrer"
      title={week.label === "Synced" ? undefined : "Shows the last synced version of this week"}>Open online</a>
      : <span className="text-stone-500" aria-disabled="true" title="Available after this week first syncs">Open online</span>}
  </div>;
}
