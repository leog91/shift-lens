"use client";

import { useState } from "react";
import { formatDuration } from "@/domain/reconciliation";
import type { buildShiftInsights } from "@/domain/reconciliation/shift-insights";
import { sortTableRows, type SortDirection } from "@/lib/table-sort";

type Insights = ReturnType<typeof buildShiftInsights>;
type SortState<Key extends string> = { key: Key; direction: SortDirection };

function SortHeading<Key extends string>({ label, column, sort, onSort }: {
  label: string; column: Key; sort: SortState<Key>; onSort: (column: Key) => void;
}) {
  const selected = sort.key === column;
  return <th scope="col" className="p-2" aria-sort={selected ? sort.direction === "asc" ? "ascending" : "descending" : undefined}>
    <button className="inline-flex items-center gap-1 rounded text-left font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" type="button" aria-label={`Sort by ${label}`} onClick={() => onSort(column)}>
      {label}<span aria-hidden="true">{selected ? sort.direction === "asc" ? "↑" : "↓" : "↕"}</span>
    </button>
  </th>;
}

export function CoworkerInsightsTable({ pairs }: { pairs: Insights["pairs"] }) {
  type Key = "coworkers" | "days" | "overlap";
  const [sort, setSort] = useState<SortState<Key>>({ key: "days", direction: "desc" });
  function onSort(key: Key) {
    setSort(previous => ({ key, direction: previous.key === key ? previous.direction === "asc" ? "desc" : "asc" : key === "coworkers" ? "asc" : "desc" }));
  }
  const rows = sortTableRows(pairs, pair => sort.key === "coworkers" ? pair.employeeNames.join(" + ") : sort.key === "days" ? pair.sharedDays : pair.overlapMinutes, sort.direction);
  return <div className="overflow-x-auto">
    <table aria-label="Coworker overlap" className="w-full text-left text-sm">
      <thead className="bg-stone-100"><tr>
        <SortHeading label="Coworkers" column="coworkers" sort={sort} onSort={onSort} />
        <SortHeading label="Shared days" column="days" sort={sort} onSort={onSort} />
        <SortHeading label="Clock overlap (before breaks)" column="overlap" sort={sort} onSort={onSort} />
      </tr></thead>
      <tbody>{rows.map(pair => <tr className="border-t" key={pair.employeeIds.join("|")}><td className="p-2">{pair.employeeNames.join(" + ")}</td><td className="p-2">{pair.sharedDays}</td><td className="p-2">{formatDuration(pair.overlapMinutes)}</td></tr>)}</tbody>
    </table>
  </div>;
}

export function EmployeePatternsTable({ people }: { people: Insights["people"] }) {
  type Key = "employee" | "morning" | "afternoon" | "evening" | "overnight" | "days" | "weeks" | "first" | "last";
  const [sort, setSort] = useState<SortState<Key>>({ key: "employee", direction: "asc" });
  function onSort(key: Key) {
    setSort(previous => ({ key, direction: previous.key === key ? previous.direction === "asc" ? "desc" : "asc" : key === "employee" ? "asc" : "desc" }));
  }
  const rows = sortTableRows(people, person => {
    switch (sort.key) {
      case "employee": return person.employeeName;
      case "days": return person.recordedDays;
      case "weeks": return person.observedWeeks;
      case "first": return person.firstSeen;
      case "last": return person.lastSeen;
      default: return person.patterns[sort.key];
    }
  }, sort.direction);
  const columns: Array<[Key, string]> = [["employee", "Employee"], ["morning", "Morning"], ["afternoon", "Afternoon"], ["evening", "Evening/night"], ["overnight", "Overnight"], ["days", "Observed days"], ["weeks", "Observed weeks"], ["first", "First reviewed record"], ["last", "Last reviewed record"]];
  return <div className="overflow-x-auto">
    <table aria-label="Employee shift patterns" className="w-full text-left text-sm">
      <thead className="bg-stone-100"><tr>{columns.map(([key, label]) => <SortHeading key={key} label={label} column={key} sort={sort} onSort={onSort} />)}</tr></thead>
      <tbody>{rows.map(person => <tr className="border-t" key={person.employeeId}>
        <td className="p-2">{person.employeeName}</td><td className="p-2">{person.patterns.morning}</td><td className="p-2">{person.patterns.afternoon}</td><td className="p-2">{person.patterns.evening}</td><td className="p-2">{person.patterns.overnight}</td><td className="p-2">{person.recordedDays}</td><td className="p-2">{person.observedWeeks}</td><td className="p-2">{person.firstSeen ?? "Unknown"}</td><td className="p-2">{person.lastSeen ?? "Unknown"}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
