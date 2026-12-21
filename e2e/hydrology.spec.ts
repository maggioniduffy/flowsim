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
  await expect(page.locator(".hydro-chart").last().locator(".chart-key").filter({ hasText: "Comparación" })).toBeVisible();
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
  await expect(page.locator(".hydro-chart").last().locator(".chart-key")).toHaveText(["Caso base", "Mayores pérdidas"]);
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
    await expect(flow.locator(".chart-key").filter({ hasText: "Pérdidas revisadas" })).toBeVisible();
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

test("builds tools from entered values and applies only explicit choices", async ({ page }) => {
  await page.goto("/hydrology");
  await page.getByRole("button", { name: "Cargar caso sintético" }).click();
  await page.getByTestId("hydro-schematic").getByRole("button", { name: "Subcuenca", exact: true }).click();
  await page.getByRole("button", { name: "Abrir herramienta de tormenta" }).click();
  await page.getByLabel("Duraciones IDF (min)").fill("5 10 15");
  await page.getByLabel("Períodos de retorno IDF (años)").fill("10 25");
  await page.getByLabel("Intensidades IDF (mm/h)").fill("60 72\n48 60\n40 50");
  await page.getByLabel("Fuente de la IDF").fill("IDF de prueba");
  await page.getByLabel("Período de la IDF").fill("1981–2010");
  await page.getByLabel("Duración del bloque (min)").fill("5");
  await page.getByLabel("Duración de la tormenta (min)").fill("15");
  await page.getByLabel("Período de retorno de la tormenta (años)").fill("25");
  await page.getByRole("button", { name: "Calcular tormenta" }).click();
  const { alternatingBlockStorm, estimateTimeOfConcentration, measureBasin, measureChannel, rationalPeakDischargeM3s } = await import("../src/hydro");
  const storm = alternatingBlockStorm({
    durationsMinutes: [5, 10, 15], returnPeriodsYears: [10, 25], intensitiesMmH: [[60,72],[48,60],[40,50]],
    source: "IDF de prueba", period: "1981–2010",
  }, 5, 15, 25);
  const number = new Intl.NumberFormat("es", { maximumSignificantDigits: 4 });
  for (const depth of storm.blockDepthsMm) await expect(page.getByTestId("design-storm-result")).toContainText(number.format(depth));
  await expect(page.getByLabel("Lluvia asignada").locator("option")).toHaveCount(2);
  const addStorm = page.getByRole("button", { name: "Agregar tormenta a las lluvias" });
  await addStorm.click();
  await expect(addStorm).toBeDisabled();
  await expect(page.getByLabel("Lluvia a editar").locator("option:checked")).toHaveText("Tormenta de diseño");
  await expect(page.getByLabel("Fuente", { exact: true })).toHaveValue("IDF de prueba");
  await expect(page.getByLabel("Período", { exact: true })).toHaveValue("1981–2010");
  await expect(page.getByLabel("Período de retorno (años)", { exact: true })).toHaveValue("25");
  await page.getByText("Tiempo de concentración", { exact: true }).click();
  await page.getByLabel("Longitud del cauce principal de Kirpich (m)").fill("800");
  await page.getByLabel("Pendiente media del cauce principal de Kirpich (m/m)").fill("0.04");
  for (const [label, value] of [
    ["Longitud del curso de agua más largo (mi)", "1"],
    ["Desnivel entre el punto más alto de la cuenca y la salida (ft)", "250"],
    ["Longitud del cauce o recorrido evaluado por Témez (m)", "1300"],
    ["Pendiente media de ese mismo cauce o recorrido (m/m)", "0.03"],
    ["Longitud del cauce principal de Giandotti (m)", "800"],
    ["Área de la cuenca (km²)", "2"],
    ["Altura media de la cuenca sobre la salida (m)", "70"],
    ["Longitud del recorrido de flujo más largo desde la divisoria hasta la salida (m)", "2000"],
    ["Pendiente media del terreno de la cuenca (m/m)", "0.08"],
    ["Número de curva para retardo NRCS (adimensional)", "75"],
  ]) await page.getByLabel(label, { exact: true }).fill(value);
  await expect(page.getByRole("button", { name: "Aplicar tiempo de concentración" })).toBeDisabled();
  const tc = estimateTimeOfConcentration({ mainChannelLengthM: 800, channelSlopeMPerM: 0.04 }).kirpich.minutes!;
  await expect(page.getByText("11,56 min", { exact: true })).toBeVisible();
  await expect(page.getByText(/publicaciones originales.*sin consultar y sin verificar/i)).toBeVisible();
  await page.getByLabel("Método para aplicar").selectOption("kirpich");
  await page.getByRole("button", { name: "Aplicar tiempo de concentración" }).click();
  await expect(page.getByLabel("Tiempo de concentración (min)", { exact: true }).first()).toHaveValue(String(tc));
  await page.getByText("Chequeo racional", { exact: true }).click();
  await page.getByLabel("Coeficiente de escorrentía (adimensional)").fill("0.6");
  await page.getByLabel("Intensidad del chequeo racional (mm/h)").fill("32");
  await page.getByLabel("Área del chequeo racional (km²)").fill("2");
  await page.getByRole("button", { name: "Calcular pico racional" }).click();
  await expect(page.getByTestId("rational-result").getByText("Pico racional", { exact: true })).toBeVisible();
  await expect(page.getByTestId("rational-result")).toContainText(`${number.format(rationalPeakDischargeM3s(0.6, 32, 2))} m³/s`);
  await page.getByText("Morfometría", { exact: true }).click();
  const geometry = { type: "Polygon" as const, coordinates: [[[-70, -38], [-69.99, -38], [-69.99, -37.99], [-70, -38]]]
    .map(ring => ring.map(([x,y]) => [x,y] as [number, number])) };
  const line = { type: "LineString" as const, coordinates: [[-70, -38], [-69.99, -38]] as [number, number][] };
  await page.getByLabel("Archivo de geometría").setInputFiles({
    name: "cuenca.geojson", mimeType: "application/geo+json",
    buffer: Buffer.from(JSON.stringify({ type: "FeatureCollection", features: [
      { type: "Feature", properties: { name: "Cuenca de prueba", area: "<b>99</b>" }, geometry },
      { type: "Feature", properties: { name: "Cauce de prueba" }, geometry: line },
    ] })),
  });
  const feature = page.getByLabel("Entidad geométrica");
  await expect(feature).toHaveValue("");
  await feature.selectOption({ label: "Cauce de prueba" });
  await expect(page.getByTestId("morphometry-result")).toContainText(number.format(measureChannel(line).mainChannelLengthM));
  await feature.selectOption({ label: "Cuenca de prueba" });
  const measured = measureBasin(geometry);
  await expect(page.getByTestId("morphometry-result")).toContainText(number.format(measured.basinAreaKm2));
  await expect(page.getByTestId("morphometry-result")).toContainText("<b>99</b>");
  await page.getByRole("button", { name: "Aplicar área a la subcuenca" }).click();
  await expect(page.getByLabel("Área (km²)", { exact: true })).toHaveValue(String(measured.basinAreaKm2));
  await page.getByRole("button", { name: "Ejecutar", exact: true }).click();
  await expect(page.getByTestId("hydro-outlet")).toBeVisible();
  await expect(page.getByTestId("rational-result")).toContainText(number.format(rationalPeakDischargeM3s(0.6, 32, 2)));
  const manual = "Ingresaste estos valores sin especificar fuente ni período.";
  await expect(page.getByLabel("Longitud del cauce principal de Kirpich (m)")).toHaveAccessibleDescription(manual);
  await expect(page.getByTestId("rational-result")).toContainText(manual);
  await expect(page.getByTestId("morphometry-result")).toContainText("cuenca.geojson · período sin especificar");
  const appliedTc = page.getByText(/^Tiempo de concentración aplicado a/);
  const appliedArea = page.getByText(/^Área aplicada a/);
  await expect(appliedTc).toBeVisible();
  await expect(appliedArea).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [{ width: 1280, height: 800 }, { width: 375, height: 812 }, { width: 640, height: 400 }]) {
      await page.setViewportSize(size);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
      if (screenshotDirectory) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `${screenshotDirectory}/tools-${theme}-${size.width}x${size.height}.png`, fullPage: true });
        if (size.width === 1280) {
          await page.getByText("Herramientas de diseño", { exact: true }).scrollIntoViewIfNeeded();
          await page.screenshot({ path: `${screenshotDirectory}/tools-${theme}-desktop-open.png` });
        }
      }
    }
  }
  await page.getByRole("button", { name: "Cargar caso sintético" }).click();
  await expect(appliedTc).toHaveCount(0);
  await expect(appliedArea).toHaveCount(0);
  await expect(addStorm).toBeEnabled();
  await expect(page.getByText("11,56 min", { exact: true })).toBeVisible();
  await expect(page.getByTestId("morphometry-result")).toContainText(number.format(measured.basinAreaKm2));
});


test("applies time of concentration to the selected scenario override and clears edited tool previews", async ({ page }) => {
  await page.goto("/hydrology");
  await page.getByRole("button", { name: "Cargar caso sintético" }).click();
  await page.getByTestId("hydro-schematic").getByRole("button", { name: "Subcuenca", exact: true }).click();
  await page.getByLabel("Reemplazar Transformación").check();
  const tools = page.getByRole("button", { name: "Abrir herramienta de tiempo de concentración" });
  await tools.last().click();
  await page.getByLabel("Longitud del cauce principal de Kirpich (m)").fill("800");
  await page.getByLabel("Pendiente media del cauce principal de Kirpich (m/m)").fill("0.04");
  await page.getByLabel("Método para aplicar").selectOption("kirpich");
  await page.getByRole("button", { name: "Aplicar tiempo de concentración" }).click();
  const elapsed = page.getByLabel("Tiempo de concentración (min)", { exact: true });
  await expect(elapsed.first()).toHaveValue("25");
  await expect(elapsed.last()).not.toHaveValue("25");
  await expect(page.getByText("Tiempo de concentración aplicado a Subcuenca · Mayores pérdidas.")).toBeVisible();
  await page.getByText("Tiempo de concentración", { exact: true }).click();
  await page.getByText("Tiempo de concentración", { exact: true }).click();
  await expect(page.getByLabel("Longitud del cauce principal de Kirpich (m)")).toHaveValue("800");
  await page.getByText("Chequeo racional", { exact: true }).click();
  await page.getByLabel("Coeficiente de escorrentía (adimensional)").fill("0.6");
  await page.getByLabel("Intensidad del chequeo racional (mm/h)").fill("32");
  await page.getByLabel("Área del chequeo racional (km²)").fill("2");
  await page.getByRole("button", { name: "Calcular pico racional" }).click();
  await expect(page.getByTestId("rational-result")).not.toBeEmpty();
  await page.getByLabel("Área del chequeo racional (km²)").fill("3");
  await expect(page.getByTestId("rational-result")).toBeEmpty();
});

test("replaces absent geometry inputs and keeps source attribution only on copied fields", async ({ page }) => {
  await page.goto("/hydrology");
  await page.getByText("Tiempo de concentración", { exact: true }).click();
  const meanElevation = page.getByLabel("Altura media de la cuenca sobre la salida (m)");
  const relief = page.getByLabel("Desnivel entre el punto más alto de la cuenca y la salida (ft)");
  const basinSlope = page.getByLabel("Pendiente media del terreno de la cuenca (m/m)");
  const channelSlope = page.getByLabel("Pendiente media del cauce principal de Kirpich (m/m)");
  const otherSlope = page.getByLabel("Pendiente media de ese mismo cauce o recorrido (m/m)");
  await meanElevation.fill("72");
  await relief.fill("235");
  await basinSlope.fill("0.05");
  await channelSlope.fill("0.03");
  await otherSlope.fill("0.02");

  await page.getByText("Morfometría", { exact: true }).click();
  const features = [
    { type: "Feature", properties: { name: "Polígono" }, geometry: {
      type: "Polygon", coordinates: [[[-70, -38], [-69.99, -38], [-69.99, -37.99], [-70, -38]]],
    } },
    { type: "Feature", properties: { name: "Línea" }, geometry: {
      type: "LineString", coordinates: [[-70, -38], [-69.99, -38]],
    } },
  ];
  await page.getByLabel("Archivo de geometría").setInputFiles({
    name: "nueva.geojson", mimeType: "application/geo+json",
    buffer: Buffer.from(JSON.stringify({ type: "FeatureCollection", features })),
  });
  const feature = page.getByLabel("Entidad geométrica");
  await feature.selectOption({ label: "Polígono" });
  await page.getByRole("button", { name: "Pasar datos de cuenca a tiempo de concentración" }).click();
  await expect(meanElevation).toHaveValue("");
  await expect(relief).toHaveValue("");
  await expect(basinSlope).toHaveValue("");
  await expect(channelSlope).toHaveValue("0.03");
  const area = page.getByLabel("Área de la cuenca (km²)");
  await expect(area).toHaveAccessibleDescription(/nueva\.geojson · período sin especificar/);

  await page.getByLabel("Archivo de geometría").setInputFiles({
    name: "cauce.geojson", mimeType: "application/geo+json", buffer: Buffer.from(JSON.stringify(features[1])),
  });
  await page.getByLabel("Definición de cauce que cumple esta línea").selectOption("kirpich");
  await page.getByRole("button", { name: "Pasar datos de cauce a tiempo de concentración" }).click();
  await expect(channelSlope).toHaveValue("");
  await expect(otherSlope).toHaveValue("0.02");
  await expect(area).toHaveAccessibleDescription(/nueva\.geojson/);
  const length = page.getByLabel("Longitud del cauce principal de Kirpich (m)");
  await expect(length).toHaveAccessibleDescription(/cauce\.geojson/);
  await area.fill("3");
  await expect(area).toHaveAccessibleDescription("Ingresaste los demás valores sin especificar fuente ni período.");
  await expect(length).toHaveAccessibleDescription(/cauce\.geojson/);
});


test("loads the guide case and compares the documented outlet runs", async ({ page }) => {
  const { fileURLToPath } = await import("node:url");
  await page.goto("/hydrology");
  await page.getByLabel("Cargar JSON").setInputFiles(
    fileURLToPath(new URL("../docs/examples/event-hydrology.json", import.meta.url)),
  );
  await expect(page.getByLabel("Nombre del caso")).toHaveValue("Evento de ejemplo");
  await page.getByRole("checkbox", { name: "Mayores pérdidas", exact: true }).check();
  await page.getByRole("button", { name: "Ejecutar", exact: true }).click();
  await expect(page.getByTestId("hydro-outlet")).toContainText("7,389 m³/s");
  await expect(page.getByRole("row", { name: /Salida Mayores pérdidas/ })).toContainText("3,609");
});

test("anchors the hydrograph at zero and keeps four run colours stable", async ({ page }) => {
  const { readFile } = await import("node:fs/promises");
  const fixture = parseHydroCase(await readFile(new URL("../docs/examples/event-hydrology.json", import.meta.url), "utf8"));
  const basin = fixture.elements.find(item => item.kind === "subbasin")!;
  const caseData = parseHydroCase({
    ...fixture,
    elements: fixture.elements.map(item => item.kind === "subbasin"
      ? { ...item, baseflow: { method: "constant", dischargeM3s: 2 } } : item),
    scenarios: [
      ...fixture.scenarios,
      ...[5, 6].map((depth, index) => ({
        id: `s${index + 2}`, name: `Escenario ${index + 2}`,
        overrides: [{ element: basin.id, loss: { method: "initial-constant", initialLossMm: depth, constantRateMmH: 5 } }],
      })),
    ],
  });
  await page.goto("/hydrology");
  await page.getByLabel("Cargar JSON").setInputFiles({
    name: "comparacion.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(caseData)),
  });
  for (const name of ["Escenario 3", "Mayores pérdidas", "Escenario 2"]) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }
  const run = page.getByRole("button", { name: "Ejecutar", exact: true });
  await run.click();
  const flow = page.locator("figure.hydro-chart").last();
  const plot = flow.locator(".plot-axes");
  await expect(plot.locator(".plot-y-ticks .plot-tick").first()).toHaveText("0");
  const first = Number((await plot.locator("polyline.water").getAttribute("points"))!.split(" ")[0].split(",")[1]);
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(1000);
  const legend = flow.locator("figcaption .chart-key");
  await expect(legend).toHaveText(["Caso base", "Mayores pérdidas", "Escenario 2", "Escenario 3"]);
  const swatch = legend.locator("line");
  const palettes = {
    light: ["rgb(58, 110, 143)", "rgb(196, 87, 27)", "rgb(109, 40, 217)", "rgb(0, 153, 107)"],
    dark: ["rgb(127, 169, 198)", "rgb(224, 96, 42)", "rgb(154, 108, 240)", "rgb(69, 214, 160)"],
  };
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    expect(await swatch.evaluateAll(lines => lines.map(line => getComputedStyle(line).stroke))).toEqual(palettes[theme]);
    expect(await plot.locator("polyline").evaluateAll(lines => lines.map(line => getComputedStyle(line).stroke))).toEqual(palettes[theme]);
    const dashes = await swatch.evaluateAll(lines => lines.map(line => getComputedStyle(line).strokeDasharray));
    expect(new Set(dashes).size).toBe(4);
    for (const size of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
      await page.setViewportSize(size);
      await flow.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
      if (screenshotDirectory) await page.screenshot({
        path: `${screenshotDirectory}/four-runs-${theme}-${size.width}x${size.height}.png`,
      });
    }
  }
  await page.getByRole("checkbox", { name: "Mayores pérdidas", exact: true }).uncheck();
  await run.click();
  await expect(legend).toHaveText(["Caso base", "Escenario 2", "Escenario 3"]);
  expect(await swatch.evaluateAll(lines => lines.map(line => getComputedStyle(line).stroke)))
    .toEqual([palettes.dark[0], palettes.dark[2], palettes.dark[3]]);
});
