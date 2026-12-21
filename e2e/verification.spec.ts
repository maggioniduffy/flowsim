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

test("S6 axis ticks stay 12 CSS pixels and separated at desktop and phone widths", async ({ page }) => {
  await page.goto("/verification");
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    const ticks = page.locator(".profile .plot-x-ticks .plot-tick:visible");
    await expect(ticks.first()).toHaveCSS("font-size", "12px");
    await expect(ticks.first()).toHaveCSS("font-variant-numeric", "tabular-nums");
    expect(await ticks.evaluateAll(labels => labels.every((label, i) => i === 0
      || labels[i - 1].getBoundingClientRect().right < label.getBoundingClientRect().left))).toBe(true);
    expect(await page.locator(".profile").first().evaluate(profile => {
      const box = profile.getBoundingClientRect();
      return Array.from(profile.querySelectorAll(".plot-tick")).every(tick => {
        const bounds = tick.getBoundingClientRect();
        return !bounds.width || (bounds.left >= box.left && bounds.right <= box.right);
      });
    })).toBe(true);
  }
});

test("S7 reads plotted values by keyboard, pointer and touch", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, locale: "en-US" });
  try {
    const page = await context.newPage();
    await page.goto("/verification?lang=en");
    await page.getByRole("button", { name: "Rain" }).click();
    const plot = page.getByRole("img", { name: /Volume.*Time.*Numerical, Analytic/ });
    const readout = page.locator(".chart-readout").first();
    await expect(plot).toHaveAttribute("tabindex", "0");
    await plot.focus();
    await page.keyboard.press("Home");
    await expect(readout).toHaveText(/Time \(s\).*0.*Numerical.*m³.*Analytic.*m³/);
    const first = await readout.textContent();
    await page.keyboard.press("ArrowRight");
    await expect(readout).not.toHaveText(first!);
    await page.keyboard.press("ArrowLeft");
    await expect(readout).toHaveText(first!);
    await page.keyboard.press("End");
    await expect(readout).toHaveText(/Time \(s\).*2/);
    await page.keyboard.press("Escape");
    await expect(readout).toBeHidden();
    const svg = plot.locator("svg");
    const box = (await svg.boundingBox())!;
    await svg.tap({ position: { x: 1, y: box.height / 2 } });
    await expect(readout).toHaveText(first!);
    await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2);
    await expect(readout).toHaveText(/Time \(s\).*2/);
  } finally {
    await context.close();
  }
});
