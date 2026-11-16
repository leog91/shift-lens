export type SortDirection = "asc" | "desc";
export type SortValue = string | number | null;

/** Sort raw numbers/dates, not their formatted labels. Unknowns stay last in
 * either direction; equal values keep their original ranking. */
export function sortTableRows<T>(rows: readonly T[], value: (row: T) => SortValue, direction: SortDirection): T[] {
  return rows.map((row, index) => ({ row, index, value: value(row) })).sort((a, b) => {
    if (a.value == null || b.value == null) return a.value == null && b.value == null ? a.index - b.index : a.value == null ? 1 : -1;
    const compared = typeof a.value === "number" && typeof b.value === "number"
      ? a.value - b.value
      : String(a.value).localeCompare(String(b.value), "en", { numeric: true, sensitivity: "base" });
    return compared ? compared * (direction === "asc" ? 1 : -1) : a.index - b.index;
  }).map(item => item.row);
}
