import { expect, test } from "@playwright/test";

test("opens the measured report and compares analytic profiles in both languages", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Verificación" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Verificación del solver");
  await expect(page.getByRole("heading", { name: "Lago en reposo" })).toBeVisible();
  await expect(page.getByRole("table")).toContainText("Caudal unitario máximo");
  await expect(page.getByText("caso sintético", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "Delestre et al. (2013), SWASHES" })).toBeVisible();
  await expect(page.getByRole("img", { name: /Tirante.*Numérico, Analítico/ })).toBeVisible();

  await page.getByRole("button", { name: "Stoker" }).click();
  const simulation = page.getByRole("combobox", { name: "Simulación" });
  await expect(simulation.locator("option")).not.toHaveCount(1);
  await simulation.selectOption("1");
  const selected = await simulation.inputValue();
  await expect(page.getByRole("table")).toContainText("Error de posición del frente de choque");

  await page.getByTestId("preferences-menu").click();
  await page.getByTestId("language-toggle").click();
  await expect(page.getByRole("heading", { name: "Stoker dam break" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Simulation" })).toHaveValue(selected);
  await expect(page.getByRole("table")).toContainText("Shock position error");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Rain" }).click();
  await expect(page.getByRole("img", { name: /Volume.*Time.*Numerical, Analytic/ })).toBeVisible();
  await expect(page.getByText("Simulated period 0–2 s", { exact: false })).toBeVisible();
  await expect(page.getByRole("table")).toContainText("Relative volume error");
});

test("keeps the report usable in dark theme at the mobile breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/verification?lang=en");
  await expect(page.getByRole("heading", { name: "Lake at rest" })).toBeVisible();
  await page.getByTestId("preferences-menu").click();
  const theme = page.getByTestId("theme-toggle");
  await theme.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(theme).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Thacker" }).click();
  await expect(page.getByRole("table")).toContainText("Relative velocity L1 error");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("indicates an unavailable report when the report request fails", async ({ page }) => {
  await page.route("**/verification-report.json", (route) => route.abort());
  await page.goto("/verification");
  await expect(page.getByRole("status")).toHaveText("Informe de verificación no disponible.");
});
