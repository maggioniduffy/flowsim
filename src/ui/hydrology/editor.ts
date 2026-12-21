import { element } from "../dom";
import { button, choice, field, grid, group } from "../channel/controls";
import { svgNode } from "../plot/svg";
import type { HydroStrings } from "../hydrology-i18n";
import { MAX_HYDRO_RUNS } from "../../results/hydro-controller";
import {
  emptyElement, emptyRain, flowOrder, methods, parameters, removalReferences, setRainMode,
  type BlockDraft, type BlockKey, type ElementDraft, type HydroDraft, type Method, type MethodBlock,
  type OverrideDraft, type RainDraft, type ScenarioDraft,
} from "./draft";

type Option = readonly [string, string];

type NamedItem = ElementDraft | RainDraft | ScenarioDraft;

export function draftItemName(draft: HydroDraft, item: NamedItem, t: HydroStrings): string {
  if (item.name.trim()) return item.name.trim();
  if ("kind" in item) return t[item.kind];
  if ("series" in item) return `${t.rainfall} ${draft.hyetographs.indexOf(item) + 1}`;
  return `${t.scenario} ${draft.scenarios.indexOf(item) + 1}`;
}

const nameLabels = new WeakMap<HTMLElement, () => string>();

function bindName(node: HTMLElement, name: () => string): void {
  node.dataset.hydroName = "";
  nameLabels.set(node, name);
  node.textContent = name();
}

export function refreshDraftLabels(root: HTMLElement): void {
  for (const node of root.querySelectorAll<HTMLElement>("[data-hydro-name]")) {
    const label = nameLabels.get(node)?.();
    if (label !== undefined && node.textContent !== label) node.textContent = label;
  }
}

interface Selection {
  element?: string;
  rain?: string;
  scenario?: string;
  kind: ElementDraft["kind"] | "";
  diagram: boolean;
  compared: Set<string>;
}

interface Actions {
  edit: (renamed?: boolean) => void;
  redraw: (focus?: string) => void;
  selectElement: (id: string, focus?: string) => void;
  compare: () => void;
  report: (text: string) => void;
  openConcentration: (id: string, scenario?: string) => void;
  concentrationAction: string;
  openStorm: () => void;
  stormAction: string;
}

function check(label: string, checked: boolean, change?: (checked: boolean) => void, key?: string): HTMLLabelElement {
  const wrapper = element("label", undefined, "channel-checkbox hydro-check");
  const control = element("input");
  control.type = "checkbox";
  control.checked = checked;
  if (key) control.dataset.channelFocus = key;
  if (change) control.addEventListener("change", () => change(control.checked));
  else control.disabled = true;
  wrapper.append(control, element("span", label));
  return wrapper;
}

function actions(...children: HTMLElement[]): HTMLDivElement {
  const row = element("div", undefined, "channel-actions");
  row.append(...children);
  return row;
}

export function drawing(draft: HydroDraft, selection: Selection, t: HydroStrings, select: Actions["selectElement"]): HTMLElement {
  const network = element("div", undefined, selection.diagram ? "hydro-diagram" : "hydro-flow-list");
  network.dataset.testid = "hydro-schematic";
  const ordered = flowOrder(draft.elements);
  if (!ordered.length) network.append(element("p", t.emptyNetwork, "muted"));
  const downstream = new Map(ordered.map(item => [item.id, item]));
  const nodes = element("ol");
  network.append(nodes);
  const rowIndex = new Map(ordered.map(({ id }, i) => [id, i]));
  for (const item of ordered) {
    const row = element("li");
    const key = `node-${draft.elements.indexOf(item)}`;
    const node = button(draftItemName(draft, item, t), () => select(item.id, key));
    node.title = draftItemName(draft, item, t);
    node.dataset.channelFocus = key;
    node.setAttribute("aria-pressed", String(item.id === selection.element));
    const to = downstream.get(item.downstream);
    const target = item.kind === "outlet" ? undefined : to ? draftItemName(draft, to, t) : t.disconnected;
    const type = element("span", t[item.kind], selection.diagram ? "hydro-node-kind muted" : "visually-hidden");
    type.id = `hydro-${key}-kind`;
    row.append(node, type);
    if (target) {
      const connection = element("span", `${t.downstream} ${target}`, selection.diagram ? "visually-hidden" : "muted");
      connection.id = `hydro-${key}-connection`;
      node.setAttribute("aria-describedby", `${type.id} ${connection.id}`);
      row.append(connection);
    } else if (!selection.diagram) row.append(element("span", t.outlet, "muted"));
    nodes.append(row);
  }
  if (selection.diagram && ordered.length) {
    // The graph uses the same fixed row pitch as the button list.
    const pitch = 52;
    const center = (row: number) => row * pitch + 26;
    const edges = svgNode("svg", {
      height: ordered.length * pitch,
      class: "hydro-network-edges", viewBox: `0 0 64 ${ordered.length * pitch}`,
      preserveAspectRatio: "none", "aria-hidden": "true",
    });
    const lanes: number[] = [];
    ordered.forEach(({ downstream }, from) => {
      const to = rowIndex.get(downstream);
      if (to === undefined || to <= from) return;
      let lane = lanes.findIndex(end => end <= from || end === to);
      if (lane === -1) lane = lanes.length;
      lanes[lane] = to;
      const x = 4 + 54 / (1 + lane / 3);
      const startY = center(from) + 4;
      const endY = center(to) - 4;
      edges.append(svgNode("path", {
        d: `M63 ${startY}H${x}V${endY}H61 M57 ${endY - 4}L61 ${endY}L57 ${endY + 4}`,
        "vector-effect": "non-scaling-stroke",
      }));
    });
    network.append(edges);
  }
  return network;
}

const blocksPerPage = 50;
const rainPages = new WeakMap<RainDraft, number>();

export function showRainBlock(rain: RainDraft, index: number): void {
  rainPages.set(rain, Math.floor(index / blocksPerPage));
}

export function hydroEditor(draft: HydroDraft, selection: Selection, t: HydroStrings, action: Actions): HTMLElement[] {
  const name = (item: NamedItem) => draftItemName(draft, item, t);
  const choose = (label: string, value: string, list: Option[], update: (value: string) => void, path: string) =>
    choice(label, value, [["", t.choose], ...list], update, path);

  function namedChoice(label: string, value: string, items: readonly NamedItem[], update: (value: string) => void,
    path: string, placeholder = false): HTMLDivElement {
    const list: Option[] = items.map(item => [item.id, name(item)]);
    const node = placeholder ? choose(label, value, list, update, path) : choice(label, value, list, update, path);
    const entries = new Map(items.map(item => [item.id, item]));
    for (const option of node.querySelectorAll("option")) {
      const item = entries.get(option.value);
      if (item) bindName(option, () => name(item));
    }
    return node;
  }

  function edit(update: () => void, redraw?: string, renamed = false): void {
    update();
    action.edit(renamed);
    if (redraw !== undefined) action.redraw(redraw);
  }

  function text(label: string, value: string, update: (value: string) => void, path: string, numeric = false): HTMLDivElement {
    // Keep raw strings, including partial numbers, until validation.
    const wrapper = field(label, value, next => edit(() => update(next), undefined, path.endsWith(".name")), "text", path);
    if (numeric) wrapper.querySelector("input")!.inputMode = "decimal";
    return wrapper;
  }

  function rainChoice(value: string, update: (value: string) => void, path: string) {
    return namedChoice(t.hyetograph, value, draft.hyetographs, next => edit(() => update(next)), path, true);
  }

  function controlSection(): HTMLElement {
    const { control } = draft;
    return group(t.case, grid(
      text(t.name, draft.name, value => { draft.name = value; }, "name"),
      text(t.provenance, draft.provenance, value => { draft.provenance = value; }, "provenance"),
    ), grid(
      text(t.start, control.start, value => { control.start = value; }, "control.start"),
      text(t.end, control.end, value => { control.end = value; }, "control.end"),
    ), text(t.step, control.timeStepMinutes, value => { control.timeStepMinutes = value; }, "control.timeStepMinutes", true));
  }

  function rainFields(rain: RainDraft): HTMLElement[] {
    const prefix = `hyetographs[${draft.hyetographs.indexOf(rain)}]`;
    const data = `${prefix}.data`;
    const mode = choice(t.mode, rain.mode, [["intensity", t.intensity], ["depth", t.depth]] as const, (next) => {
      if (!setRainMode(rain, next)) {
        action.report(t.invalidMode);
        action.redraw(`${data}.mode`);
        return;
      }
      action.edit();
      action.redraw(`${data}.mode`);
    }, `${data}.mode`);
    const inputs = grid(
      text(t.rainName, rain.name, value => { rain.name = value; }, `${prefix}.name`),
      text(t.source, rain.source, value => { rain.source = value; rain.verified = false; }, `${data}.source`),
      text(t.period, rain.period, value => { rain.period = value; rain.verified = false; }, `${data}.period`),
      text(t.duration, rain.durationS, value => { rain.durationS = value; rain.verified = false; }, `${data}.durationS`, true),
      text(t.years, rain.returnPeriodYears, value => { rain.returnPeriodYears = value; rain.verified = false; },
        `${data}.returnPeriodYears`, true),
      mode,
    );
    // Large generated hyetographs should not mount thousands of inputs at once.
    const lastPage = Math.max(0, Math.ceil(rain.series.length / blocksPerPage) - 1);
    const page = Math.min(rainPages.get(rain) ?? 0, lastPage);
    const offset = page * blocksPerPage;
    const blocks = rain.series.slice(offset, offset + blocksPerPage).map((point, slot) => {
      const index = offset + slot;
      const path = `${data}.series[${index}]`;
      const remove = button(t.removeBlock, () => edit(() => {
        rain.series.splice(index, 1);
        rain.verified = false;
      }, `${data}.durationS`));
      return group(`${t.block} ${index + 1}`, grid(
        text(t.blockStart, point.t_s, value => { point.t_s = value; rain.verified = false; }, `${path}.t_s`, true),
        text(t[rain.mode], point.amount, value => { point.amount = value; rain.verified = false; },
        `${path}.intensity_mm_h`, true),
      ), remove);
    });
    const add = button(t.addBlock, () => {
      const index = rain.series.length;
      edit(() => {
        rain.series.push({ t_s: "", amount: "" });
        showRainBlock(rain, index);
        rain.verified = false;
      }, `${data}.series[${index}].t_s`);
    });
    add.dataset.channelFocus = `${data}.series`;
    const remove = button(t.removeRain, () => {
      const linked = removalReferences(draft, rain.id, true);
      if (linked.length) return action.report(`${t.linked} ${linked.map(name).join(", ")}.`);
      edit(() => {
        draft.hyetographs.splice(draft.hyetographs.indexOf(rain), 1);
        selection.rain = draft.hyetographs[0]?.id;
      }, "rain-picker");
    });
    function pageButton(label: string, next: number): HTMLButtonElement {
      const control = button(label, () => {
        rainPages.set(rain, next);
        action.redraw(`${data}.series[${next * blocksPerPage}].t_s`);
      });
      return control;
    }
    const pages = page > 0 || page < lastPage ? actions(
      ...(page > 0 ? [pageButton(t.previousBlocks, page - 1)] : []),
      ...(page < lastPage ? [pageButton(t.nextBlocks, page + 1)] : []),
    ) : undefined;
    return [inputs, ...(pages ? [pages] : []), ...blocks, actions(add, remove)];
  }

  function rainSection(): HTMLElement {
    const rain = draft.hyetographs.find(({ id }) => id === selection.rain);
    const add = button(t.addRain, () => {
      const next = emptyRain(crypto.randomUUID());
      edit(() => {
        draft.hyetographs.push(next);
        selection.rain = next.id;
      }, `hyetographs[${draft.hyetographs.length}].name`);
    });
    const pick = namedChoice(t.rainPicker, rain?.id ?? "", draft.hyetographs, (id) => {
      selection.rain = id;
      action.redraw("rain-picker");
    }, "rain-picker");
    return group(t.rainfall, actions(add, button(action.stormAction, action.openStorm),
      ...(draft.hyetographs.length > 1 ? [pick] : [])), ...(rain ? rainFields(rain) : []));
  }

  function blockEditor(key: MethodBlock, block: BlockDraft, path: string): HTMLElement {
    const methodsForBlock = Object.keys(methods[key]) as Method[];
    const choices: Option[] = methodsForBlock.map(method => [method, t[method]]);
    const controls: HTMLElement[] = [choose(t[`${key}Method`], block.method, choices,
      method => edit(() => { block.method = method as BlockDraft["method"]; }, `${path}.method`), `${path}.method`)];
    for (const parameter of parameters(key, block.method)) {
      const value = block.values[parameter] ?? "";
      if (parameter === "kUnit") {
        controls.push(choose(t.kUnit, value, [["minutes", t.minutes], ["hours", t.hours]], next =>
          edit(() => { block.values.kUnit = next; }, `${path}.k.unit`), `${path}.k.unit`));
      } else {
        const label = parameter === "kValue" && block.values.kUnit ? `${t.kValue} (${t[block.values.kUnit as "minutes" | "hours"]})`
          : t[parameter];
        controls.push(text(label, value, next => { block.values[parameter] = next; },
          `${path}.${parameter === "kValue" ? "k.value" : parameter}`, true));
      }
    }
    return grid(...controls);
  }

  function elementFields(item: ElementDraft): HTMLElement[] {
    const path = `elements[${draft.elements.indexOf(item)}]`;
    const common = [text(t.elementName, item.name, value => { item.name = value; }, `${path}.name`)];
    if (item.kind !== "outlet") {
      common.push(namedChoice(t.downstream, item.downstream, draft.elements.filter(
        candidate => candidate !== item && candidate.kind !== "subbasin"), value =>
        edit(() => { item.downstream = value; }), `${path}.downstream`, true));
    }
    if (item.kind === "subbasin") common.push(
      text(t.area, item.areaKm2, value => { item.areaKm2 = value; }, `${path}.areaKm2`, true),
      rainChoice(item.hyetograph, value => { item.hyetograph = value; }, `${path}.hyetograph`),
    );
    return [
      grid(...common),
      ...(item.kind === "subbasin" ? (["loss", "transform", "baseflow"] as const).map(key =>
        blockEditor(key, item[key], `${path}.${key}`)) : []),
      ...(item.kind === "reach" ? [blockEditor("routing", item.routing, `${path}.routing`)] : []),
      ...(item.kind === "subbasin" && item.transform.method ? [
        actions(button(action.concentrationAction, () => action.openConcentration(item.id))),
      ] : []),
      actions(button(t.removeElement, () => {
        const linked = removalReferences(draft, item.id);
        if (linked.length) return action.report(`${t.linked} ${linked.map(name).join(", ")}.`);
        edit(() => {
          draft.elements.splice(draft.elements.indexOf(item), 1);
          selection.element = draft.elements.find(({ kind }) => kind === "outlet")?.id ?? draft.elements[0]?.id;
        }, "new-element-kind");
      })),
    ];
  }

  function networkSection(): HTMLElement {
    const current = draft.elements.find(({ id }) => id === selection.element);
    const display = element("div", undefined, "segmented");
    for (const mode of ["schematic", "list"] as const) {
      const toggle = button(t[mode], () => {
        selection.diagram = mode === "schematic";
        action.redraw(mode);
      });
      toggle.classList.remove("pill");
      toggle.dataset.channelFocus = mode;
      toggle.setAttribute("aria-pressed", String(selection.diagram === (mode === "schematic")));
      display.append(toggle);
    }
    const diagram = element("div");
    diagram.dataset.hydroNetwork = "";
    diagram.append(drawing(draft, selection, t, action.selectElement));
    const add = button(t.addElement, () => {
      if (!selection.kind) return;
      const item = emptyElement(crypto.randomUUID(), selection.kind);
      edit(() => {
        draft.elements.push(item);
        selection.element = item.id;
      }, `elements[${draft.elements.length}].name`);
    });
    add.disabled = !selection.kind;
    const kind = choose(t.kind, selection.kind, (["subbasin", "reach", "junction", "outlet"] as const)
      .filter(value => value !== "outlet" || !draft.elements.some(({ kind }) => kind === "outlet"))
      .map(value => [value, t[value]]), next => {
        selection.kind = next as Selection["kind"];
        add.disabled = !next;
      }, "new-element-kind");
    if (selection.kind === "outlet" && draft.elements.some(({ kind }) => kind === "outlet")) add.disabled = true;
    return group(t.network, display, diagram, grid(kind, add), ...(current ? elementFields(current) : []));
  }

  function overrideFields(scenario: ScenarioDraft, override: OverrideDraft, index: number): HTMLElement {
    const item = draft.elements.find(({ id }) => id === override.element)!;
    const path = `scenarios[${draft.scenarios.indexOf(scenario)}].overrides[${index}]`;
    const blocks: BlockKey[] = item.kind === "reach" ? ["routing"] : ["loss", "transform", "baseflow", "hyetograph"];
    const fields: HTMLElement[] = [];
    for (const block of blocks) {
      const key = `${path}.${block}-enabled`;
      fields.push(check(`${t.replace} ${t[block]}`, override[block] !== undefined, enabled => edit(() => {
        if (!enabled) delete override[block];
        else if (block === "hyetograph") override.hyetograph = item.hyetograph;
        else override[block] = structuredClone(item[block]);
      }, key), key));
      if (block === "hyetograph" && override.hyetograph !== undefined) fields.push(
        rainChoice(override.hyetograph, value => { override.hyetograph = value; }, `${path}.hyetograph`));
      else if (block !== "hyetograph" && override[block]) fields.push(blockEditor(block, override[block], `${path}.${block}`));
    }
    if (override.transform?.method) fields.push(actions(
      button(action.concentrationAction, () => action.openConcentration(item.id, scenario.id))));
    fields.push(actions(button(t.removeOverride, () => edit(
      () => scenario.overrides.splice(index, 1), "override-target"))));
    const section = group(name(item), ...fields);
    bindName(section.querySelector("legend")!, () => name(item));
    return section;
  }

  function scenarioSection(): HTMLElement {
    const scenario = draft.scenarios.find(({ id }) => id === selection.scenario);
    const create = button(t.addScenario, () => {
      const next: ScenarioDraft = { id: crypto.randomUUID(), name: "", overrides: [] };
      edit(() => {
        draft.scenarios.push(next);
        selection.scenario = next.id;
        if (selection.compared.size < MAX_HYDRO_RUNS - 1) selection.compared.add(next.id);
      }, `scenarios[${draft.scenarios.length}].name`);
    });
    if (!scenario) return group(t.scenarios, create);
    const path = `scenarios[${draft.scenarios.indexOf(scenario)}]`;
    const pick = namedChoice(t.editScenario, scenario.id, draft.scenarios, (id) => {
      selection.scenario = id;
      action.redraw("scenario-picker");
    }, "scenario-picker");
    const remove = button(t.removeScenario, () => edit(() => {
      draft.scenarios.splice(draft.scenarios.indexOf(scenario), 1);
      selection.compared.delete(scenario.id);
      selection.scenario = draft.scenarios[0]?.id;
    }, "scenario-picker"));
    const eligible = draft.elements.filter(item => (item.kind === "subbasin" || item.kind === "reach")
      && !scenario.overrides.some(override => override.element === item.id));
    let target = "";
    const add = button(t.addOverride, () => {
      if (!target) return;
      edit(() => scenario.overrides.push({ element: target }), `${path}.overrides[${scenario.overrides.length}]`
        + (draft.elements.find(({ id }) => id === target)?.kind === "reach" ? ".routing-enabled" : ".loss-enabled"));
    });
    add.disabled = true;
    const chooseTarget = namedChoice(t.overrideTarget, target, eligible, value => {
      target = value;
      add.disabled = !target;
    }, "override-target", true);
    const comparison = group(t.comparison, check(t.base, true), ...draft.scenarios.map((item, index) => {
      const key = `compare-${index}`;
      const input = check(name(item), selection.compared.has(item.id), enabled => {
        if (enabled) selection.compared.add(item.id);
        else selection.compared.delete(item.id);
        action.compare();
        action.redraw(key);
      }, key);
      if (!selection.compared.has(item.id) && selection.compared.size >= MAX_HYDRO_RUNS - 1) {
        input.querySelector("input")!.disabled = true;
      }
      bindName(input.querySelector("span")!, () => name(item));
      return input;
    }));
    return group(t.scenarios, actions(create, remove),
      grid(...(draft.scenarios.length > 1 ? [pick] : []),
        text(t.scenarioName, scenario.name, value => { scenario.name = value; }, `${path}.name`)),
      grid(chooseTarget, add), ...scenario.overrides.map((override, i) => overrideFields(scenario, override, i)), comparison);
  }

  return [controlSection(), networkSection(), rainSection(), scenarioSection()];
}
