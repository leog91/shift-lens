import { test, expect } from "@playwright/test";

test("insights expose separate sources, history, staffing and draft-only future patterns", async ({ page }) => {
  await page.goto("/insights?period=all");
  await expect(page.getByRole("heading", { name: "Who shares the most shifts?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "How many people each day?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Possible future shifts — historical patterns only" })).toBeVisible();
  await page.getByRole("combobox", { name: "Insights period" }).selectOption("month");
  await page.getByLabel("Insights month").fill("2026-07");
  await page.getByRole("combobox", { name: "Insights data source" }).selectOption("planned");
  await page.getByRole("combobox", { name: "Staffing weekday" }).selectOption("5");
  await page.getByRole("button", { name: "Apply insight filters" }).click();
  await expect(page).toHaveURL(/basis=planned/);
  await expect(page.getByRole("combobox", { name: "Staffing weekday" })).toHaveValue("5");
  await expect(page.getByText(/Reviewed planned records only/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
});

test("WhatsApp export contains paper requests, not employee or payroll information", async ({ page }) => {
  await page.goto("/insights?period=all&requestWeek=demo-week-27");
  const text = page.getByRole("textbox", { name: "Missing sheets WhatsApp message 1" });
  await expect(text).toBeVisible();
  const draft = await text.inputValue();
  expect(draft).toContain("daily actual-hours sheets");
  expect(draft).not.toContain("Alex Example");
  expect(draft).not.toContain("paid");
  await text.fill(`${draft}\nPlease send when convenient.`);
  await expect(text).toHaveValue(/Please send when convenient/);
  await expect(page.getByRole("button", { name: "Download text file" })).toBeVisible();
});

test("previous and next week preserve the applied insights filters", async ({ page }) => {
  await page.goto("/insights?period=week%3Ademo-week-27&basis=planned&weekday=5");
  const employee = page.getByRole("combobox", { name: "Insights employee" });
  const employeeId = await employee.locator("option").nth(1).getAttribute("value");
  expect(employeeId).toBeTruthy();
  await employee.selectOption(employeeId!);
  await page.getByRole("button", { name: "Apply insight filters" }).click();
  await expect(page).toHaveURL(/employee=[^&]+/);
  await page.getByRole("link", { name: /Previous week/ }).click();
  await expect(page.getByRole("combobox", { name: "Insights period" })).not.toHaveValue("week:demo-week-27");
  await expect(employee).toHaveValue(employeeId!);
  await expect(page.getByRole("combobox", { name: "Insights data source" })).toHaveValue("planned");
  await expect(page.getByRole("combobox", { name: "Staffing weekday" })).toHaveValue("5");
  await page.getByRole("link", { name: /Next week/ }).click();
  await expect(page.getByRole("combobox", { name: "Insights period" })).toHaveValue("week:demo-week-27");
  await expect(employee).toHaveValue(employeeId!);
});

test("coworker and employee-pattern columns toggle numeric and alphabetical sorting", async ({ page }) => {
  await page.goto("/insights?period=all");
  const coworkers = page.getByRole("table", { name: "Coworker overlap" });
  const overlap = coworkers.getByRole("button", { name: "Sort by Clock overlap (before breaks)", exact: true });
  await overlap.click();
  await expect(coworkers.getByRole("columnheader").nth(2)).toHaveAttribute("aria-sort", "descending");
  const clockMinutes = async () => coworkers.locator("tbody tr").evaluateAll(rows => rows.map(row => {
    const text = row.querySelectorAll("td")[2].textContent ?? "";
    return Number(/(\d+)h/.exec(text)?.[1] ?? 0) * 60 + Number(/(\d+)m/.exec(text)?.[1] ?? 0);
  }));
  const descending = await clockMinutes();
  expect(descending).toEqual([...descending].sort((a, b) => b - a));
  await overlap.click();
  await expect(coworkers.getByRole("columnheader").nth(2)).toHaveAttribute("aria-sort", "ascending");
  expect(await clockMinutes()).toEqual([...descending].sort((a, b) => a - b));
  await coworkers.getByRole("button", { name: "Sort by Coworkers", exact: true }).click();
  await expect(coworkers.getByRole("columnheader").first()).toHaveAttribute("aria-sort", "ascending");
  await coworkers.getByRole("button", { name: "Sort by Shared days", exact: true }).click();
  await expect(coworkers.getByRole("columnheader").nth(1)).toHaveAttribute("aria-sort", "descending");

  const patterns = page.getByRole("table", { name: "Employee shift patterns" });
  const morning = patterns.getByRole("button", { name: "Sort by Morning", exact: true });
  await morning.click();
  await expect(patterns.getByRole("columnheader").nth(1)).toHaveAttribute("aria-sort", "descending");
  const numericColumn = (index: number) => patterns.locator("tbody tr").evaluateAll((rows, column) => rows.map(row => Number(row.querySelectorAll("td")[column].textContent)), index);
  const morningCounts = await numericColumn(1);
  expect(morningCounts).toEqual([...morningCounts].sort((a, b) => b - a));
  await morning.click();
  await expect(patterns.getByRole("columnheader").nth(1)).toHaveAttribute("aria-sort", "ascending");
  expect(await numericColumn(1)).toEqual([...morningCounts].sort((a, b) => a - b));
  await patterns.getByRole("button", { name: "Sort by Evening/night", exact: true }).click();
  await expect(patterns.getByRole("columnheader").nth(3)).toHaveAttribute("aria-sort", "descending");
  const eveningCounts = await numericColumn(3);
  expect(eveningCounts).toEqual([...eveningCounts].sort((a, b) => b - a));
  await patterns.getByRole("button", { name: "Sort by Employee", exact: true }).click();
  await expect(patterns.getByRole("columnheader").first()).toHaveAttribute("aria-sort", "ascending");
});
