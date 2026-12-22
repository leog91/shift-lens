import { expect, test } from "@playwright/test";

test("a local profile can enter total-only pay alongside an existing breakdown", async ({ page }) => {
  await page.goto("/settings/business");
  const format = page.getByLabel("Paid-hours format for new entries");
  await expect(format).toHaveValue("breakdown");
  await expect(page.getByLabel("Friday")).toHaveValue("23:00");
  await format.selectOption("total-only");
  await page.getByLabel("Friday").fill("");
  await page.getByRole("button", { name: "Save business settings" }).click();
  await expect(page.getByText("Business settings saved.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(format).toHaveValue("total-only");
  await expect(page.getByLabel("Friday")).toHaveValue("");
  await expect(page.getByLabel("Monday")).toHaveValue("22:00");

  await page.goto("/weeks/business-payroll/payroll");
  const total = page.getByRole("heading", { name: "Fictional one" }).locator("..");
  await total.getByRole("button", { name: "Add paid hours" }).click();
  await expect(total.getByRole("status")).toHaveText("Enter a total in non-negative whole minutes.");
  await total.getByLabel("Total paid minutes").fill("480");
  await total.getByRole("checkbox").check();
  await total.getByRole("button", { name: "Add paid hours" }).click();
  await expect(total.getByRole("status")).toHaveText("Saved.");

  await page.reload();
  await expect(page.getByLabel("Total paid minutes")).toHaveValue("480");
  await expect(page.getByLabel("Ordinary minutes")).toHaveValue("60");
  await page.goto("/weeks/business-payroll/comparison");
  const row = page.getByRole("row", { name: /Fictional one/ });
  await expect(row.getByRole("cell", { name: "—", exact: true })).toHaveCount(2);
  await expect(row.getByRole("cell", { name: "matches", exact: true })).toBeVisible();
});
