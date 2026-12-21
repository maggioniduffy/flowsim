import { expect, test } from "@playwright/test";
import { parseHydroCase, runHydroCase } from "../src/hydro";

test("builds and compares a case, exchanges files and keeps the narrow UI reachable", async ({ page }) => {
  await page.goto("/hydrology");
  await expect(page.getByRole("heading", { name: "Hidrología" })).toBeVisible();
  const fill = async (label: string, value: string) => page.getByLabel(label, { exact: true }).fill(value);
  await fill("Nombre del caso", "Prueba");
  await fill("Procedencia del caso", "Datos de prueba");
  await fill("Inicio (ISO 8601 con zona)", "2026-01-01T00:00Z");
  await fill("Fin (ISO 8601 con zona)", "2026-01-01T01:00Z");
  await fill("Paso de tiempo (min)", "5");
  await page.getByRole("button", { name: "Agregar lluvia" }).click();
  await fill("Nombre de la lluvia", "Pulso");
  await fill("Fuente", "Inventada");
  await fill("Período", "2026");
  await fill("Duración (s)", "300");
  await fill("Inicio del bloque (s)", "0");
  await fill("Intensidad (mm/h)", "60");
  const kind = page.getByLabel("Tipo de elemento");
  await kind.selectOption("outlet");
  await page.getByRole("button", { name: "Agregar elemento" }).click();
  await fill("Nombre del elemento", "Salida de prueba");
  await kind.selectOption("subbasin");
  await page.getByRole("button", { name: "Agregar elemento" }).click();
  await fill("Nombre del elemento", "Cuenca de prueba");
  await page.getByLabel("Descarga en").selectOption({ label: "Salida de prueba" });
  await page.getByLabel("Lluvia asignada").selectOption({ label: "Pulso" });
  await fill("Área (km²)", "1");
  await page.getByLabel("Método de pérdidas").selectOption("scs-cn");
  await fill("Número de curva (adimensional)", "100");
  await fill("Relación de abstracción inicial (adimensional)", "0.2");
  await page.getByLabel("Método de transformación").selectOption("scs-uh");
  await fill("Tiempo de concentración (min)", "1");
  await fill("Relación de retardo (adimensional)", "0.6");
  await page.getByLabel("Método de flujo base").selectOption("none");

  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Guardar JSON" }).click()]);
  const savedPath = await saved.path();
  const { readFile } = await import("node:fs/promises");
  const caseData = parseHydroCase(await readFile(savedPath, "utf8"));
  const summary = runHydroCase(caseData).elements.get(caseData.elements.find(({ kind }) => kind === "outlet")!.id)!.summary;
  await page.getByRole("button", { name: "Ejecutar" }).click();
  const outlet = page.getByTestId("hydro-outlet");
  const rounded = new Intl.NumberFormat("es", { maximumSignificantDigits: 4 });
  const whole = new Intl.NumberFormat("es", { maximumFractionDigits: 0 });
  for (const value of [rounded.format(summary.peakM3s), String(summary.timeToPeakMinutes),
    (summary.outflowVolumeM3 >= 1000 ? whole : rounded).format(summary.outflowVolumeM3)]) {
    await expect(outlet).toContainText(value);
  }
  await expect(page.getByLabel("Paso de tiempo (min)").locator("..")).toContainText("Reducí el paso de tiempo");
  await fill("Área (km²)", "-1");
  await page.getByRole("button", { name: "Ejecutar" }).click();
  await expect(page.getByLabel("Área (km²)")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Resultados desactualizados")).toBeVisible();
  await expect(outlet).toBeVisible();
  await page.getByLabel("Cargar JSON").setInputFiles(savedPath);
  await expect(page.getByLabel("Nombre del caso")).toHaveValue("Prueba");

  await page.getByRole("button", { name: "Agregar escenario" }).click();
  await fill("Nombre del escenario", "Comparación");
  await page.getByLabel("Elemento a modificar").selectOption({ label: "Cuenca de prueba" });
  await page.getByRole("button", { name: "Agregar modificación" }).click();
  await page.getByLabel("Reemplazar Pérdidas").check();
  await page.getByLabel("Método de pérdidas").last().selectOption("initial-constant");
  await fill("Pérdida inicial (mm)", "1");
  await fill("Tasa constante (mm/h)", "1");
  await page.getByRole("button", { name: "Ejecutar" }).click();
  await expect(page.locator(".hydro-end-label").filter({ hasText: "Comparación" })).toBeVisible();
  for (const name of ["Descargar hidrogramas CSV", "Descargar resumen CSV"]) {
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name }).click()]);
    expect(file.suggestedFilename()).toMatch(/\.csv$/);
  }
  const node = page.getByTestId("hydro-schematic").getByRole("button", { name: "Cuenca de prueba" });
  await node.focus();
  await page.keyboard.press("Enter");
  await expect(node).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Lista" }).click();
  await expect(page.getByTestId("hydro-schematic")).toContainText("Salida de prueba");
  await page.getByTestId("preferences-menu").click();
  await page.getByTestId("language-toggle").click();
  await expect(page.getByRole("heading", { name: "Hydrology", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  for (const viewport of [{ width: 375, height: 812 }, { width: 640, height: 400 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole("navigation").getByRole("link")).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  }
});

test("keeps large draft networks navigable and reports blocked removals", async ({ page }) => {
  const { syntheticCase } = await import("../src/ui/hydrology/draft");
  const example = syntheticCase("en");
  const basin = example.elements[0];
  const input = { ...example, scenarios: [], elements: [
    ...Array.from({ length: 18 }, (_, i) => ({ ...basin, id: `basin-${i}`, name: `Subbasin ${i + 1}` })),
    ...example.elements.slice(1),
  ] };
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/hydrology?lang=en");
  await page.getByLabel("Load JSON").setInputFiles({
    name: "network.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(input)),
  });
  const drawing = page.getByTestId("hydro-schematic");
  await expect(drawing.getByRole("button")).toHaveCount(20);
  await expect(drawing.getByRole("button").last()).toHaveText("Outlet");
  await drawing.getByRole("button", { name: "Reach" }).click();
  await page.getByRole("button", { name: "Remove element" }).click();
  await expect(page.getByRole("alert")).toContainText("Subbasin 18");
  await page.getByLabel("Routing method").selectOption("muskingum");
  await expect(page.getByLabel("K unit")).toHaveValue("");
  await page.getByLabel("K value", { exact: true }).fill("12");
  await page.getByLabel("K unit").selectOption("hours");
  await page.getByLabel("X (dimensionless)").fill("0.4");
  await page.getByLabel("Subreaches (count)").fill("2");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByLabel("K value (h)").locator("..")).toContainText("stability interval");
  await page.getByLabel("Load JSON").setInputFiles({
    name: "bad.json", mimeType: "application/json", buffer: Buffer.from("<script>"),
  });
  await expect(page.getByRole("alert")).toContainText("not valid JSON");
  await expect(drawing.getByRole("button")).toHaveCount(20);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

const screenshotDirectory = process.env.HYDRO_SCREENSHOTS;
test("renders the compared synthetic case at the requested viewport sizes", async ({ page }) => {
  const sizes = [{ width: 1280, height: 800 }, { width: 375, height: 812 }, { width: 640, height: 400 }];
  await page.goto("/hydrology");
  await page.getByRole("button", { name: "Cargar caso sintético" }).click();
  await page.getByRole("button", { name: "Ejecutar" }).click();
  await expect(page.locator(".hydro-end-label")).toHaveCount(2);
  const plots = page.locator(".hydro-chart");
  await expect(plots).toHaveCount(2);
  await plots.last().locator(".plot-axes").focus();
  await page.keyboard.press("ArrowRight");
  await expect(plots.last().locator(".chart-readout")).toContainText("Mayores pérdidas");
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const viewport of sizes) {
      await page.setViewportSize(viewport);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
      if (screenshotDirectory) {
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          window.scrollTo(0, 0);
        });
        await page.screenshot({
          path: `${screenshotDirectory}/${theme}-${viewport.width}x${viewport.height}.png`, fullPage: true,
        });
      }
    }
  }
  await page.setViewportSize(sizes[0]);
  const results = page.getByRole("region", { name: "Resultados" });
  await plots.last().scrollIntoViewIfNeeded();
  await expect.poll(() => results.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  if (screenshotDirectory) {
    await results.evaluate(panel => {
      const charts = panel.querySelector(".hydro-charts")!;
      window.scrollTo(0, 600);
      panel.scrollTop += charts.getBoundingClientRect().top - panel.getBoundingClientRect().top - 16;
    });
    await page.screenshot({ path: `${screenshotDirectory}/dark-desktop-charts.png` });
  }
  await results.evaluate(panel => { panel.scrollTop = 0; });
  await page.getByLabel("Paso de tiempo (min)").fill("7");
  await page.getByRole("button", { name: "Ejecutar" }).click();
  await expect(page.getByLabel("Paso de tiempo (min)")).toHaveAttribute("aria-invalid", "true");
  if (screenshotDirectory) await page.screenshot({ path: `${screenshotDirectory}/form-errors.png` });
  await page.setViewportSize(sizes[1]);
  const field = page.getByLabel("Tipo de elemento");
  await field.evaluate(node => {
    window.scrollTo(0, node.getBoundingClientRect().top + scrollY - 5);
    (node as HTMLElement).focus({ preventScroll: true });
  });
  const strip = page.locator(".hydro-notice");
  await expect.poll(async () => (await field.boundingBox())!.y - (await strip.boundingBox())!.height).toBeGreaterThanOrEqual(0);
  expect((await strip.boundingBox())!.width).toBe((await page.locator("main").boundingBox())!.width);
  if (screenshotDirectory) await page.screenshot({ path: `${screenshotDirectory}/dark-375-scrolled-notice.png` });
});

test.describe("T7a review", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/hydrology");
    await page.getByRole("button", { name: "Cargar caso sintético" }).click();
  });

  test("refreshes draft reference labels in place without exposing IDs", async ({ page }) => {
    await page.getByTestId("hydro-schematic").getByRole("button", { name: "Subcuenca", exact: true }).click();
    await page.getByRole("button", { name: "Agregar lluvia" }).click();
    const assigned = page.getByLabel("Lluvia asignada", { exact: true });
    await expect(assigned.locator("option").last()).toHaveText("Lluvia 2");
    const rainfall = page.getByLabel("Nombre de la lluvia");
    await rainfall.fill("Nuev");
    await rainfall.press("Home");
    await rainfall.press("ArrowRight");
    await rainfall.press("a");
    await expect(rainfall).toBeFocused();
    await expect(rainfall).toHaveValue("Nauev");
    expect(await rainfall.evaluate(node => (node as HTMLInputElement).selectionStart)).toBe(2);
    await expect(assigned.locator("option").last()).toHaveText("Nauev");
    await expect(page.getByLabel("Lluvia a editar").locator("option:checked")).toHaveText("Nauev");
    await assigned.selectOption({ label: "Nauev" });
    await page.getByLabel("Nombre del elemento").fill("");
    await page.getByRole("button", { name: "Quitar lluvia" }).click();
    await expect(page.getByRole("alert")).toContainText("Subcuenca");
    await expect(page.getByRole("alert")).not.toContainText(/[a-f\d]{8}-[a-f\d]{4}-/i);
    await page.getByLabel("Nombre del elemento").fill("Cordillera");
    await expect(page.getByTestId("hydro-schematic").getByRole("button", { name: "Cordillera" })).toBeVisible();
    await expect(page.locator("legend").filter({ hasText: "Cordillera" })).toBeVisible();
    await page.getByRole("button", { name: "Agregar escenario" }).click();
    await expect(page.getByLabel("Escenario a editar").locator("option:checked")).toHaveText("Escenario 2");
    await page.getByLabel("Nombre del escenario").fill("Nuevo");
    await expect(page.getByLabel("Escenario a editar").locator("option:checked")).toHaveText("Nuevo");
    await expect(page.getByRole("checkbox", { name: "Nuevo" })).toBeChecked();
    await page.getByLabel("Escenario a editar").selectOption({ label: "Mayores pérdidas" });
    await page.getByLabel("Nombre del escenario").fill("");
    await page.getByRole("button", { name: "Quitar elemento" }).click();
    await expect(page.getByRole("alert")).toContainText("Escenario 1");
    await expect(page.getByRole("alert")).not.toContainText(/[a-f\d]{8}-[a-f\d]{4}-/i);
  });

  test("reads the interval under the pointer including both bounds", async ({ page }) => {
    await page.getByRole("button", { name: "Ejecutar" }).click();
    const rain = page.locator(".hydro-chart").first();
    const bars = rain.locator(".plot-axes > svg");
    await bars.scrollIntoViewIfNeeded();
    const box = (await bars.boundingBox())!;
    await page.mouse.move(box.x + box.width * 3.75 / 240, box.y + box.height / 2);
    await expect(rain.locator(".chart-readout")).toContainText("0–5 min");
    await rain.locator(".plot-axes").focus();
    await page.keyboard.press("End");
    await expect(rain.locator(".chart-readout")).toContainText("235–240 min");
  });

  test("calls the total volume outflow volume", async ({ page }) => {
    await page.getByRole("button", { name: "Ejecutar" }).click();
    await expect(page.getByTestId("hydro-outlet")).toContainText("Volumen de salida");
    await expect(page.getByRole("columnheader", { name: "Volumen de salida (m³)" })).toBeVisible();
  });

  test("identifies the run in the outlet heading", async ({ page }) => {
    await page.getByRole("button", { name: "Ejecutar" }).click();
    await expect(page.getByTestId("hydro-outlet").getByRole("heading")).toHaveText("Salida · Caso base");
  });

  test("rounds displayed values while retaining exact times", async ({ page }) => {
    await page.getByRole("button", { name: "Ejecutar" }).click();
    const outlet = page.getByTestId("hydro-outlet");
    await expect(outlet.getByText("13,94 m³/s", { exact: true })).toBeVisible();
    await expect(outlet.getByText("38.665 m³", { exact: true })).toBeVisible();
    await expect(outlet.getByText("65 min", { exact: true })).toBeVisible();
    const firstRow = page.getByRole("row").filter({ hasText: "38.665" }).first();
    await expect(firstRow).toContainText("13,94");
    const flow = page.locator(".hydro-chart").last();
    await flow.locator(".plot-axes").focus();
    await page.keyboard.press("Home");
    for (let i = 0; i < 13; i++) await page.keyboard.press("ArrowRight");
    await expect(flow.locator(".chart-readout")).toContainText("Caso base: 13,94 m³/s");
    const [csv] = await Promise.all([
      page.waitForEvent("download"), page.getByRole("button", { name: "Descargar resumen CSV" }).click(),
    ]);
    const { readFile } = await import("node:fs/promises");
    const saved = await readFile(await csv.path(), "utf8");
    expect(saved).toContain("Caso base,Salida,13.944,65.000,38664.677,");
    const scenarioName = page.getByLabel("Nombre del escenario");
    await scenarioName.fill("Pérdidas revisadas");
    await expect(scenarioName).toBeFocused();
    await expect(page.getByLabel("Escenario para el CSV de hidrogramas").locator("option").last())
      .toHaveText("Pérdidas revisadas");
    await expect(flow.locator(".hydro-end-label").filter({ hasText: "Pérdidas revisadas" })).toBeVisible();
  });
});

test("keeps the exact time-domain endpoint clear of nearby ticks", async ({ page }) => {
  await page.goto("/hydrology");
  await page.getByRole("button", { name: "Cargar caso sintético" }).click();
  await page.getByLabel("Fin (ISO 8601 con zona)").fill("2026-01-01T03:25:00-03:00");
  await page.getByRole("button", { name: "Ejecutar" }).click();
  const labels = page.locator(".hydro-chart").last().locator(".plot-x-ticks");
  await expect(labels.getByText("205", { exact: true })).toBeVisible();
  await expect(labels.getByText("200", { exact: true })).toBeHidden();
});

test("preserves fractional sample times in chart readouts and tables", async ({ page }) => {
  await page.goto("/hydrology");
  await page.getByRole("button", { name: "Cargar caso sintético" }).click();
  await page.getByLabel("Fin (ISO 8601 con zona)").fill("2026-01-01T00:00:22.22222202-03:00");
  await page.getByLabel("Paso de tiempo (min)").fill("0.123456789");
  await page.getByRole("button", { name: "Ejecutar" }).click();
  const flow = page.locator(".hydro-chart").last();
  await flow.locator(".plot-axes").focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect(flow.locator(".chart-readout")).toContainText("0,123456789");
  await page.getByText("Datos del hidrograma", { exact: true }).click();
  await expect(page.getByRole("rowheader", { name: "0,123456789", exact: true })).toBeVisible();
});
