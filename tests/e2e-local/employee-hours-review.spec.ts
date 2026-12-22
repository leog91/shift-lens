import { expect, test } from "@playwright/test";

test("employee history links confirmed days, roster gaps, evidence and paid differences", async ({ page }) => {
  await page.goto("/photos");
  const photo = page.locator("article").filter({ has: page.getByText("evidence.png", { exact: true }) });
  await photo.getByLabel("Week starting").fill("2026-07-13");
  await photo.getByLabel("Employee (unknown evidence only)").selectOption("one");
  await photo.getByLabel("Note").fill("Finish and break cut off.");
  await photo.getByRole("button", { name: "Save assignment" }).click();
  await page.getByText(/^Other weeks \([1-9]\d*\)$/).click();
  await expect(photo.getByText("Employee evidence: Fictional one")).toBeVisible();

  await page.goto("/employees/one");
  const partial = page.getByRole("region", { name: "Partial evidence" });
  await expect(partial.getByText("Finish and break cut off.")).toBeVisible();
  await expect(partial.getByText("Check: Break minutes.")).toBeVisible();
  await expect(partial.getByRole("link", { name: "2026-07-14 · Review actual shift" })).toHaveAttribute("href", /\/review\?queue=actual&row=pending-evidence$/);

  const gaps = page.getByRole("region", { name: "Roster dates without confirmed hours" });
  await expect(gaps.getByText("2026-07-15")).toBeVisible();
  await gaps.getByText(/^OCR roster proposals/).click();
  await expect(gaps.getByText("2026-07-16")).toBeVisible();

  const monthly = page.getByRole("region", { name: "Monthly confirmed hours and days" });
  await monthly.getByText(/July 2026.*8h/).click();
  const confirmedDay = monthly.getByText("2026-07-13", { exact: true }).locator("..");
  await expect(confirmedDay.getByRole("link", { name: "Source sheet" })).toHaveAttribute("href", /paper\.png/);

  const payroll = page.getByRole("row", { name: /2026-07-13.*Unverified/ });
  await expect(payroll).toContainText("+1h");

  await page.goto("/employees/two");
  await expect(page.getByText("Finish and break cut off.")).toHaveCount(0);
});
