---
name: shiftlens-verify
description: Verify ShiftLens changes to OCR, shift review, worked-versus-paid hours, or verified sync with focused checks and fictional data.
---

# Verify ShiftLens changes

Follow `AGENTS.md` for the domain rules. Use the fictional demo or isolated test fixtures. For tests that write data, use a temporary profile or database. Keep real profiles, employee records, and payroll documents out of fixtures and verification output.

## Workflow

1. State the expected behavior at the entry point people actually use: an import, a review action, a totals view, or verified sync.
2. Pick the narrowest existing suite that can prove the behavior. For a bug with a practical reproduction, demonstrate the failure before editing the implementation. Add a focused regression test if existing coverage would miss it. If reproducing it in a test would require disproportionate setup, use a targeted script or a manual check with fictional data.
3. Rerun the same check after the fix. For changes that span OCR, storage, and the UI, also exercise the affected path through its normal entry point. For retryable writes, check that repeating the action doesn't duplicate rows or undo a correction.
4. Report what failed before, what passed after, and what you couldn't verify. Name the test or command and the behavior it checked.

## What to verify

- **OCR and review:** Preserve raw values. Unreadable fields stay `null` and flagged for review. Uncertain rows stay out of confirmed totals. Re-extraction preserves manual corrections and reports proposed changes.
- **Reconciliation:** Deterministic TypeScript computes confirmed worked minutes minus paid minutes. Check the relevant edge case, such as an overnight shift or a break deduction. Changing the roster alone must not change actual hours.
- **Local and hosted:** Use the local suite for edits and confirmations, and the hosted suite for the read-only dashboard. For sync changes, verify that only verified data is synced and that original documents stay local.

## Existing checks

Run these from the repository root and select the suite or file that covers the change:

| Area | Command |
| --- | --- |
| TypeScript unit tests | `bun run test:unit` |
| Python OCR tests | `(cd ocr-service && .venv/bin/python -m pytest)` |
| Fictional demo browser tests | `bun run test:e2e` |
| Local review browser tests | `bunx playwright test --config playwright.local.config.ts` |
| Hosted dashboard browser tests | `bun run test:e2e:hosted` |
