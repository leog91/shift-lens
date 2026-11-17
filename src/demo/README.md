# Demo Data

`seed.ts` contains only fictional records used by the public, read-only demo.
At runtime, `database.ts` loads this deterministic seed into an in-memory SQLite database and enables SQLite query-only mode.

The matching illustrative documents are in `public/demo/`. They are fictional SVGs, not workplace records or processed uploads.

The public demo includes **16 weeks across January–November 2026 and eight fictional employees**. The original four small weeks and their stable IDs remain available for guided examples and tests. `history.ts` adds twelve deterministic manually entered weeks, so month/year history, rankings and filters have meaningful variety.

Examples include split shifts, Sunday paid-minute categories, reviewed plans that differ from actual time, arbitrary paid-versus-worked differences, missing payroll and uncertain finish times excluded from confirmed totals. All totals use the application's deterministic integer-minute calculations. No salary, tax or entitlement examples are generated.

The additional history intentionally has **no attached source papers**: the app must show missing-sheet coverage honestly, not reuse a July image as evidence for another date. The original July 6 roster has matching reviewed planned examples; uncertain actual entries stay uncertain even when their plans are reviewed. All demo pages remain read-only.

Do not add real employee, roster, payroll, or document data here.
