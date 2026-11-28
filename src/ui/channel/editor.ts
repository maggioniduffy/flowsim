import { uncManningCatalog } from "../../terrain/manning-catalog";
import { element } from "../dom";
import { channelStrings, type Language } from "../i18n";
import { button, choice, field, grid, group, labelled } from "./controls";
import { blankSection, type ChannelDraft } from "./draft";

type EditorActions = {
  edit: () => void;
  redraw: (focus?: string) => void;
  load: (file: File) => void;
  save: () => void;
  run: () => void;
  setAdvanced: (open: boolean) => void;
};

export function channelEditor(draft: ChannelDraft, language: Language, advancedOpen: boolean, actions: EditorActions): HTMLElement {
  const t = channelStrings[language];
  const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 6 });

  function bind<K extends string>(text: string, row: Record<K, string>, key: K, focus: string) {
    return field(text, row[key], (value) => {
      row[key] = value;
      actions.edit();
    }, "number", focus);
  }

  function change<T extends string>(key: string, setter: (value: T) => void): (value: T) => void {
    return (value) => {
      setter(value);
      actions.edit();
      actions.redraw(key);
    };
  }

  function add(text: string, key: string, append: () => void): HTMLButtonElement {
    const control = button(text, () => {
      append();
      actions.edit();
      actions.redraw(key);
    });
    control.dataset.channelFocus = key;
    return control;
  }

  function remove(text: string, focus: string, discard: () => void, disabled: boolean, index: number): HTMLButtonElement {
    const control = button(text, () => {
      discard();
      actions.edit();
      actions.redraw(focus);
    });
    control.disabled = disabled;
    control.setAttribute("aria-label", `${text} ${format.format(index + 1)}`);
    return control;
  }

  const provenance = field(t.provenance, draft.provenance, (value) => {
    draft.provenance = value;
    actions.edit();
  }, "textarea", "provenance");

  function roughness(row: { n: string }, focus: string): HTMLElement {
    const nField = bind(t.manning, row, "n", focus);
    const input = nField.querySelector("input")!;
    const picker = element("details", undefined, "channel-catalog");
    const preview = element("p", undefined, "channel-citation muted");
    const choices = Object.entries(uncManningCatalog).map(([key, { reach, table, control, n, uncertainty }]) =>
      [key, `${reach} · ${t.table} ${format.format(table)}, ${t.control} ${format.format(control)} · n = ${format.format(n)} ± ${format.format(uncertainty)}`] as const);
    let selected = "";
    const apply = button(t.catalogApply, () => {
      const entry = uncManningCatalog[selected];
      if (!entry) return;
      input.value = row.n = String(entry.n);
      const lines = draft.provenance ? draft.provenance.split(/\r?\n/) : [];
      if (!lines.includes(entry.source)) {
        draft.provenance = [...lines, entry.source].join("\n");
        const textarea = provenance.querySelector("textarea")!;
        textarea.value = draft.provenance;
      }
      actions.edit();
      picker.open = false;
      input.focus();
    });
    apply.disabled = true;
    picker.append(element("summary", t.catalog), element("p", t.catalogScope, "muted"),
      choice(t.catalogEntry, "", [["", t.catalogChoose], ...choices], (key) => {
        selected = key;
        const entry = uncManningCatalog[key];
        apply.disabled = !entry;
        preview.textContent = entry ? `${choices.find(([id]) => id === key)?.[1]}\n${entry.source}` : "";
      }, `${focus}-catalog`),
      preview, apply);
    const node = element("div", undefined, "channel-roughness");
    node.append(nField, picker);
    return node;
  }

  function surveySections(): HTMLElement[] {
    return draft.sections.map((section, index) => {
      const id = `geometry.sections[${index}]`;
      const pointsKey = `${id}-add-point`;
      const intervalKey = `${id}-add-interval`;
      const pointRows = section.points.map((point, pointIndex) => grid(
        bind(t.pointStation, point, "s", `${id}.points[${pointIndex}].s`),
        bind(t.pointElevation, point, "z", `${id}.points[${pointIndex}].z`),
        remove(t.removePoint, pointsKey, () => section.points.splice(pointIndex, 1), section.points.length <= 2, pointIndex),
      ));
      const intervalRows = section.roughness.map((interval, intervalIndex) => grid(
        bind(t.intervalStart, interval, "start", `${id}.roughness[${intervalIndex}].start`), bind(t.intervalEnd, interval, "end", `${id}.roughness[${intervalIndex}].end`),
        roughness(interval, `${id}.roughness[${intervalIndex}].n`),
        remove(t.removeInterval, intervalKey, () => section.roughness.splice(intervalIndex, 1), section.roughness.length <= 1, intervalIndex),
      ));
      const positionLabel = draft.positions === "absolute" ? t.chainage : t.length;
      return group(`${t.section} ${format.format(index + 1)}`,
        grid(bind(positionLabel, section, "position", `${id}.${draft.positions === "absolute" ? "chainage" : "length"}`),
          bind(t.leftBank, section, "leftBank", `${id}.leftBank`), bind(t.rightBank, section, "rightBank", `${id}.rightBank`)),
        group(t.points, ...pointRows, add(t.addPoint, pointsKey, () => section.points.push({ s: "", z: "" }))),
        group(t.intervals, ...intervalRows, add(t.addInterval, intervalKey, () => section.roughness.push({ start: "", end: "", n: "" }))),
        remove(t.removeSection, "add-section", () => {
          draft.sections.splice(index, 1);
          if (draft.bed !== "sectionElevations" || draft.surveyDatum) return;
          if (index === 0) draft.firstElevation = draft.stations.shift()?.elevation ?? "";
          else draft.stations.splice(index - 1, 1);
        }, draft.sections.length <= 2, index),
      );
    });
  }

  function geometry(): HTMLElement {
    const selector = choice(t.geometryType, draft.geometry, [["prismatic", t.prismatic], ["surveyed", t.surveyed]],
      change("geometry.kind", (value) => { draft.geometry = value; }), "geometry.kind");
    if (draft.geometry === "surveyed") {
      return group(t.geometry, grid(selector, choice(t.stationPosition, draft.positions,
        [["absolute", t.absolute], ["relative", t.relative]],
        change("positions", (value) => { draft.positions = value; }), "positions")),
      ...surveySections(), add(t.addSection, "add-section", () => {
        const first = draft.sections[0];
        draft.sections.push(blankSection(first.points.length, first.roughness.length));
      }));
    }
    const shape = choice(t.shape, draft.shape, [["rectangular", t.rectangular], ["trapezoidal", t.trapezoidal]],
      change("geometry.shape", (value) => { draft.shape = value; }), "geometry.shape");
    const slopes = draft.shape === "trapezoidal" ? [bind(t.leftSlope, draft, "leftSlope", "geometry.leftSlope"), bind(t.rightSlope, draft, "rightSlope", "geometry.rightSlope")] : [];
    return group(t.geometry, grid(selector, shape), grid(
      bind(t.baseWidth, draft, "baseWidth", "geometry.baseWidth"), bind(t.wallHeight, draft, "wallHeight", "geometry.wallHeight"),
      ...slopes, roughness(draft, "geometry.n"),
    ));
  }

  function bedElevations(): HTMLElement[] {
    const surveyed = draft.geometry === "surveyed";
    const fields: HTMLElement[] = [];
    if (surveyed) {
      const useDatum = element("input");
      useDatum.type = "checkbox";
      useDatum.checked = draft.surveyDatum;
      useDatum.addEventListener("change", () => {
        draft.surveyDatum = useDatum.checked;
        actions.edit();
        actions.redraw("survey-datum");
      });
      const label = labelled(t.surveyDatum, useDatum, "survey-datum");
      label.classList.add("channel-checkbox");
      fields.push(label);
      if (draft.surveyDatum) return fields;
      while (draft.stations.length < draft.sections.length - 1) draft.stations.push({ length: "", elevation: "" });
    }
    fields.push(grid(bind(t.upstreamInvert, draft, "firstElevation", "bed.elevations[0]")));
    const stations = surveyed ? draft.stations.slice(0, draft.sections.length - 1) : draft.stations;
    fields.push(...stations.map((station, index) => group(`${t.section} ${format.format(index + 2)}`, grid(
      ...(!surveyed ? [bind(t.length, station, "length", `bed.downstreamLengths[${index}]`)] : []), bind(t.bedElevation, station, "elevation", `bed.elevations[${index + 1}]`),
      ...(!surveyed ? [remove(t.removeBedStation, "add-station", () => draft.stations.splice(index, 1), stations.length <= 1, index + 1)] : []),
    ))));
    if (!surveyed) fields.push(add(t.addBedStation, "add-station", () => draft.stations.push({ length: "", elevation: "" })));
    return fields;
  }

  function bed(): HTMLElement {
    const selector = choice(t.bedMode, draft.bed, [["reaches", t.reaches], ["sectionElevations", t.sectionElevations]],
      change("bed.kind", (value) => { draft.bed = value; }), "bed.kind");
    const fields = draft.bed === "sectionElevations" ? bedElevations() : [
      grid(bind(t.upstreamInvert, draft, "upstreamInvert", "bed.upstreamInvert")),
      ...draft.reaches.map((reach, index) => grid(bind(t.length, reach, "length", `bed.reaches[${index}].length`),
        bind(t.bedSlope, reach, "slope", `bed.reaches[${index}].slope`),
        remove(t.removeReach, "add-reach", () => draft.reaches.splice(index, 1), draft.reaches.length <= 1, index))),
      add(t.addReach, "add-reach", () => draft.reaches.push({ length: "", slope: "" })),
    ];
    return group(t.bed, grid(selector, bind(t.spacing, draft, "spacing", "spacing")), ...fields);
  }

  function boundary(side: "upstream" | "downstream"): HTMLElement {
    const value = draft[side];
    const optional = draft.regime === (side === "upstream" ? "subcritical" : "supercritical");
    const choices = [["stage", t.knownStage], ["normal", t.normalDepth], ["critical", t.criticalDepth]] as const;
    const options = optional ? [["", t.omitted] as const, ...choices] : [["", t.chooseBoundary] as const, ...choices];
    const path = `boundaries.${side}`;
    const fields = grid(
      choice(t[`${side}Boundary`], value.kind, options, change(path, (kind) => {
        value.kind = kind;
        value.implicit = false;
      }), path),
      ...(value.kind === "stage" ? [field(t.stage, value.stage, (stage) => {
        value.stage = stage;
        value.implicit = false;
        actions.edit();
      }, "number", `${path}.stage`)] : []),
      ...(value.kind === "normal" ? [bind(t.normalSlope, value, "slope", `${path}.slope`)] : []),
    );
    fields.classList.add("channel-boundary-fields");
    return group(t[side], fields);
  }

  const boundaries = grid(boundary("upstream"), boundary("downstream"));
  boundaries.classList.add("channel-boundaries");
  const flow = group(t.flow, grid(choice(t.regime, draft.regime,
    [["subcritical", t.subcritical], ["supercritical", t.supercritical], ["mixed", t.mixed]],
    change("regime", (value) => {
      draft.regime = value;
      if (value === "mixed" && draft.downstream.implicit) {
        draft.downstream.kind = "";
        draft.downstream.implicit = false;
      }
    }), "regime")),
    ...draft.discharges.map((discharge, index) => grid(bind(t.discharge, discharge, "value", `discharges[${index}]`),
      remove(t.removeDischarge, "add-discharge", () => draft.discharges.splice(index, 1), draft.discharges.length <= 1, index))),
    add(t.addDischarge, "add-discharge", () => draft.discharges.push({ value: "" })),
    boundaries);
  const advanced = element("details", undefined, "channel-advanced");
  advanced.open = advancedOpen;
  advanced.addEventListener("toggle", () => actions.setAdvanced(advanced.open));
  advanced.append(element("summary", t.advanced), grid(bind(t.contraction, draft, "contraction", "solver.contractionCoefficient"),
    bind(t.expansion, draft, "expansion", "solver.expansionCoefficient"), choice(t.friction, draft.friction,
      [["", t.solverDefault], ["arithmetic", t.arithmetic], ["geometric", t.geometric], ["meanConveyance", t.meanConveyance]],
      (value) => { draft.friction = value; actions.edit(); }, "solver.frictionMethod")));

  const fileInput = element("input");
  fileInput.id = "channel-case-file";
  fileInput.type = "file";
  fileInput.accept = ".json,application/json";
  fileInput.hidden = true;
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (file) actions.load(file);
    fileInput.value = "";
  });
  const files = element("div", undefined, "channel-actions");
  files.append(fileInput, button(t.load, () => fileInput.click()), button(t.save, actions.save));
  const form = element("form", undefined, "channel-editor card");
  form.noValidate = true;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    actions.run();
  });
  form.append(element("h2", t.case), files,
    grid(field(t.name, draft.name, (value) => { draft.name = value; actions.edit(); }, "text", "name"), provenance),
    geometry(), bed(), flow, advanced, button(t.run, undefined, true));
  return form;
}
