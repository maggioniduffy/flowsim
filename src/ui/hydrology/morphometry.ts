import {
  basinConcentrationInputs, channelConcentrationInputs, createMorphometryController, morphometryDemWindow, outletPosition, toolIssue, HydroToolError,
  type ConcentrationDraft, type ConcentrationGeometryGroup, type GeometryReply, type GeometryWorkerInput, type MainChannelMethod, type ToolIssue,
} from "../../results/hydro-tools";
import { COPERNICUS_GLO30_MODIFIED_NOTICE } from "../../terrain/dem";
import { attachDropZone } from "../drop-zone";
import { button, choice, grid } from "../channel/controls";
import { element } from "../dom";
import { hydroToolStrings } from "../hydrology-i18n";
import type { Language } from "../i18n";
import { toolActions, toolDetails, toolField, toolStatus, issueMessage, type GeometryOrigin } from "./tools";
import { workerTask } from "./worker-task";

const demProxy = import.meta.env.VITE_DEM_PROXY_URL;
const accepts = (file: File) => /\.(?:geojson|json|kml|kmz|zip)$/i.test(file.name);

export function mountMorphometry(initialLanguage: Language, action: {
  basinTarget: () => string | undefined;
  applyArea: (area: number) => string | undefined;
  useGeometry: (group: ConcentrationGeometryGroup, inputs: ConcentrationDraft, origin: GeometryOrigin) => void;
}) {
  const controller = createMorphometryController(async (task, signal) => {
    let dem: GeometryWorkerInput["dem"];
    const transfer: Transferable[] = [];
    if (task.kind === "import") transfer.push(task.bytes);
    if (task.kind === "measure" && task.elevation) {
      if (!demProxy) throw new HydroToolError("DEM_UNAVAILABLE");
      const bbox = morphometryDemWindow(task.geometry, task.elevation.outlet);
      // Reuse the viewer's cancellable tile loader. Transfer its raster to the measurement worker.
      const { readGlo30 } = await import("../../terrain/glo30");
      signal.throwIfAborted();
      dem = await readGlo30(bbox, demProxy, { signal });
      if (dem.elevation.buffer instanceof ArrayBuffer) transfer.push(dem.elevation.buffer);
    }
    return workerTask<GeometryWorkerInput, GeometryReply>(
      new Worker(new URL("./morphometry-worker.ts", import.meta.url), { type: "module" }),
      { task, dem }, signal, transfer,
    );
  });
  const view = element("div", undefined, "hydro-tool-group");
  let language = initialLanguage;
  let open: HTMLDetailsElement | undefined;
  let longitude = "", latitude = "";
  let localIssue: ToolIssue | undefined;
  let applied: string | undefined;
  let refresh: () => void;

  function draw() {
    const t = hydroToolStrings[language];
    const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 4 }).format;
    const picker = element("div");
    const coordinates = grid(
      toolField(t.longitude, longitude, value => editOutlet("longitude", value), "morph-lon", "decimal"),
      toolField(t.latitude, latitude, value => editOutlet("latitude", value), "morph-lat", "decimal"),
    );
    const outlet = element("div", undefined, "hydro-tool-result");
    outlet.append(element("p", t.outletHint, "muted"), coordinates);
    const source = element("p", undefined, "muted");
    const status = toolStatus();
    const target = element("p", undefined, "muted");
    const result = element("div", undefined, "hydro-tool-result");
    result.dataset.testid = "morphometry-result";
    const file = element("input");
    file.type = "file";
    file.id = "hydro-geometry-file";
    file.accept = ".geojson,.json,.kml,.kmz,.zip";
    file.className = "visually-hidden";
    file.tabIndex = -1;
    file.setAttribute("aria-label", t.file);
    const chooseFile = button(t.upload, () => file.click());
    file.addEventListener("change", () => {
      if (file.files?.[0]) load(file.files[0]);
      file.value = "";
    });
    const cancel = button(t.cancel, () => {
      controller.cancel();
      chooseFile.focus();
    });
    const query = button(t.demButton, () => {
      try {
        const position = controller.state.measurement?.kind === "basin" ? outletPosition(longitude, latitude) : undefined;
        localIssue = undefined;
        void controller.elevation(position);
      } catch (error) { localIssue = toolIssue(error, "DEM_OUTLET"); refresh(); }
    });
    const apply = button(t.applyArea, () => {
      const { measurement } = controller.state;
      if (measurement?.kind !== "basin") return;
      applied = action.applyArea(measurement.values.basinAreaKm2);
      refresh();
    });
    let shownFeatures: typeof controller.state.features | undefined;
    let renderedMeasurement: typeof controller.state.measurement;

    function resetSelection() {
      localIssue = undefined;
      applied = undefined;
      longitude = "";
      latitude = "";
      coordinates.querySelectorAll("input").forEach(node => { node.value = ""; });
    }

    function load(input: File) {
      resetSelection();
      void controller.load(input);
    }

    function editOutlet(axis: "longitude" | "latitude", value: string) {
      if (axis === "longitude") longitude = value;
      else latitude = value;
      localIssue = undefined;
      controller.resetElevation();
      refresh();
    }

    function addValues(parent: HTMLElement, entries: readonly (readonly [string, number | undefined, string])[]) {
      const values = element("dl", undefined, "hydro-tool-values");
      for (const [label, amount, unit] of entries) {
        if (amount === undefined) continue;
        values.append(element("dt", label), element("dd", `${format(amount)} ${unit}`, "num"));
      }
      if (values.children.length) parent.append(values);
    }

    function showMeasurement(): void {
      result.replaceChildren();
      const { measurement, features, index, fileName } = controller.state;
      if (!measurement || index === undefined) return;
      const feature = features[index];
      const { source, period, issues } = measurement.values;
      const origin = {
        source: source ? `${fileName} · ${source.name}` : fileName,
        period: period ?? source?.period,
      };
      result.append(element("h3", feature.name),
        element("p", `${t.source} · ${fileName}${source ? "" : ` · ${t.unspecifiedPeriod}`}`),
        element("p", `${t.projection} · ${t.localTm}`, "muted"));
      if (measurement.kind === "basin") {
        const v = measurement.values;
        addValues(result, [[t.area, v.basinAreaKm2, "km²"], [t.perimeter, v.perimeterM, "m"],
          [t.minElevationM, v.minElevationM, "m"], [t.maxElevationM, v.maxElevationM, "m"],
          [t.meanElevationM, v.meanElevationM, "m"], [t.outletElevationM, v.outletElevationM, "m"],
          [t.meanElevationAboveOutletMResult, v.meanElevationAboveOutletM, "m"],
          [t.basinReliefToOutletM, v.basinReliefToOutletM, "m"], [t.meanBasinSlopeMPerMResult, v.meanBasinSlopeMPerM, "m/m"]]);
      } else {
        const v = measurement.values;
        addValues(result, [[t.length, v.mainChannelLengthM, "m"], [t.startElevationM, v.startElevationM, "m"],
          [t.endElevationM, v.endElevationM, "m"], [t.elevationDropM, v.elevationDropM, "m"],
          [t.channelSlopeMPerM, v.channelSlopeMPerM, "m/m"]]);
      }
      if (measurement.kind === "basin") {
        result.append(toolActions(button(t.useBasinInputs, () =>
          action.useGeometry("basin", basinConcentrationInputs(measurement.values), origin))));
      } else if (measurement.values.mainChannelLengthM > 0 && !issues.includes("channel-disconnected")) {
        let method: MainChannelMethod | "" = "";
        const use = button(t.useChannelInputs, () => {
          if (method) action.useGeometry(method, channelConcentrationInputs(measurement.values, method), origin);
        });
        use.disabled = true;
        const supported = ["kirpich", "temez", "giandotti"] as const;
        result.append(choice(t.channelMethod, method, [["", t.choose], ...supported.map(id => [id, t[id]] as const)],
          value => { method = value; use.disabled = !value; }, "tool-geometry-method"), toolActions(use));
      }
      if (source) {
        result.append(element("p", `${t.demSource} · ${source.name} · ${period ?? source.period}`));
        if (source.verticalDatum) result.append(element("p", `${t.verticalDatum} · ${source.verticalDatum}`));
        result.append(element("p", COPERNICUS_GLO30_MODIFIED_NOTICE, "muted"));
      }
      if (issues.length) {
        const list = element("ul");
        for (const issue of issues) list.append(element("li", t[issue]));
        result.append(list);
      }
      const attributes = Object.entries(feature.attributes);
      if (attributes.length) {
        const list = element("dl", undefined, "hydro-tool-values");
        for (const [key, value] of attributes) {
          list.append(element("dt", key), element("dd", typeof value === "string" ? value : JSON.stringify(value)));
        }
        result.append(element("h3", t.attributes), list);
      }
    }

    refresh = () => {
      const { features, index, measurement, fileName, pending, issue, detail, cancelled } = controller.state;
      if (features !== shownFeatures) {
        shownFeatures = features;
        const options = features.map((feature, i) => [String(i), feature.name] as const);
        picker.replaceChildren(...(options.length > 1 ? [choice(t.feature, index === undefined ? "" : String(index),
          [["", t.choose], ...options], value => {
            resetSelection();
            void controller.select(value === "" ? undefined : Number(value));
          }, "tool-feature")] : []));
      }
      if (measurement !== renderedMeasurement) {
        renderedMeasurement = measurement;
        showMeasurement();
      }
      source.textContent = measurement ? "" : fileName;
      cancel.hidden = !pending;
      query.disabled = Boolean(pending) || !measurement;
      outlet.hidden = !demProxy || measurement?.kind !== "basin";
      apply.hidden = measurement?.kind !== "basin";
      const label = action.basinTarget();
      apply.disabled = !label || Boolean(pending);
      target.textContent = measurement?.kind === "basin" ? (label ? `${t.target} · ${label}` : t.selectBasin) : "";
      const issueValue = localIssue ?? (issue ? { issue, detail } : undefined);
      status.textContent = issueValue ? issueMessage(issueValue, language)
        : pending === "elevation" ? t.loadingElevation : pending === "measure" ? t.measuring : pending === "import" ? t.reading
        : cancelled ? t.geometryCancelled : applied ? `${t.appliedArea} ${applied}.`
        : fileName && !features.length ? t.emptyFeature : features.length > 1 && index === undefined ? t.pickFeature : "";
    };

    const previous = open?.open;
    open = toolDetails(t.morphometry, element("p", t.formats, "muted"),
      toolActions(chooseFile, file, cancel), source, picker, result, target, toolActions(apply),
      element("p", demProxy ? t.demHint : t.demOff, "muted"),
      ...(demProxy ? [outlet, toolActions(query)] : []), status);
    open.open = Boolean(previous);
    attachDropZone(open, { accept: accepts, onFiles: files => load(files[0]), isDisabled: () => false, label: () => t.drop });
    view.replaceChildren(open);
    refresh();
    if (controller.state.measurement) showMeasurement();
  }

  draw();
  controller.subscribe(() => refresh());
  return {
    view,
    resetCase() { applied = undefined; refresh(); },
    refreshTarget() { refresh(); },
    update(next: Language) { language = next; draw(); },
  };
}
