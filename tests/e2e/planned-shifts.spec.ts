import { test, expect } from "@playwright/test";

test("weekly planned shifts stay separate from actual and payroll data", async ({ page }) => {
  await page.goto("/weeks/demo-week-27/roster");
  await expect(page.getByRole("heading", { name: "Planned shifts", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Planned vs confirmed hours" })).toBeVisible();
  await expect(page.getByText(/Missing actual records are not zero hours/)).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Matched-day difference" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm estimate" })).toHaveCount(0);
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(page).toHaveURL(/\/weeks\/demo-week-28\/roster$/);
  await expect(page.getByRole("heading", { name: "Planned shifts", exact: true })).toBeVisible();
});

test("roster image and review are side by side, with a persistent employee filter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/weeks/demo-week-28/roster");
  await expect(page.getByAltText("demo-weekly-roster.svg")).toBeVisible();
  const source = page.getByRole("region", { name: "Roster source image" });
  const workspace = page.getByTestId("roster-review-workspace");
  const left = await source.boundingBox();
  const right = await workspace.locator(":scope > div").boundingBox();
  expect(right!.x).toBeGreaterThan(left!.x);
  await page.getByRole("combobox", { name: "Filter planned shifts by employee" }).selectOption("employee-alex-example");
  await expect(page).toHaveURL(/employee=employee-alex-example/);
  await page.getByRole("link", { name: "Previous week" }).click();
  await expect(page).toHaveURL(/demo-week-27\/roster\?employee=employee-alex-example$/);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
});

test("roster batch is read-only in demo mode", async ({ page }) => {
  await page.goto("/rosters");
  await expect(page.getByRole("heading", { name: "Rosters", exact: true })).toBeVisible();
  await expect(page.getByText("Batch processing is available only in the local workspace.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Extract remaining rosters" })).toHaveCount(0);
});

test("expanded demo shows reviewed planned comparisons without inventing source papers", async ({ page }) => {
  await page.goto("/weeks/demo-history-2026-11-02/roster");
  const comparison = page.getByRole("table", { name: "Weekly recorded subtotals and matched-day differences by employee" });
  const alex = comparison.getByRole("row").filter({ has: page.getByRole("cell", { name: "Alex Example", exact: true }) });
  await expect(alex).not.toContainText("Not available");
  await expect(alex).not.toContainText("Not comparable yet");
  await expect(alex).toContainText("4/4 recorded days comparable");
  await expect(page.getByRole("button", { name: "Confirm estimate", exact: true })).toHaveCount(0);
  await page.goto("/weeks/demo-history-2026-11-02/actual?date=2026-11-02");
  await expect(page.getByText("Possible missing actual sheets", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /no daily sheet attached/ }).first()).toBeVisible();
  await page.goto("/weeks/demo-history-2026-11-02/review");
  await page.getByRole("link", { name: "Other review items (1)" }).click();
  await expect(page.getByText(/Fictional incomplete finish time/).first()).toBeVisible();
});
