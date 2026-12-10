import { expect, test } from "@playwright/test";

test("tests a model without saving it, persists the selected default, and restores legacy OCR", async ({ page }) => {
  await page.goto("/settings/extraction");
  await expect(page.getByText(/^Current default: Legacy PaddleOCR/)).toBeVisible();
  await page.getByLabel("Model").selectOption("pp-ocrv6-medium");
  await page.getByLabel("Execution device").selectOption("cpu");
  await page.getByRole("button", { name: "Test availability" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Available on cpu" })).toBeVisible();
  await expect(page.getByText(/^Current default: Legacy PaddleOCR/)).toBeVisible();

  await expect(page.getByLabel("Model")).toHaveValue("pp-ocrv6-medium");
  await expect(page.getByLabel("Execution device")).toHaveValue("cpu");
  await page.getByRole("button", { name: "Save default" }).click();
  await expect(page.getByText(/^Current default: PP-OCRv6 medium · cpu/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Model")).toHaveValue("pp-ocrv6-medium");

  await page.getByRole("button", { name: "Restore legacy defaults" }).click();
  await expect(page.getByLabel("Model")).toHaveValue("legacy");
  await expect(page.getByLabel("Execution device")).toHaveValue("auto");
});
