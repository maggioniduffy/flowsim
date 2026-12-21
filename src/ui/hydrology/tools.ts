import {
  buildDesignStorm, calculateConcentration, calculateRational, replaceConcentrationGeometry, toolIssue,
  type ConcentrationDraft, type ConcentrationField, type ConcentrationGeometryGroup, type RationalDraft, type StormDraft, type ToolIssue,
} from "../../results/hydro-tools";
import type { AlternatingBlockStorm, ConcentrationInputs, ConcentrationMethod } from "../../hydro";
import { element } from "../dom";
import { button, choice, field, grid } from "../channel/controls";
import { concentrationNotes, hydroToolIssues, hydroToolStrings } from "../hydrology-i18n";
import type { Language } from "../i18n";
import { dataTable } from "./results";

export type ToolStrings = typeof hydroToolStrings.es;
export interface ToolDestination { label: string; ready: boolean }

export interface GeometryOrigin { source: string; period?: string }

interface ToolActions {
  addStorm: (storm: AlternatingBlockStorm["hyetograph"]) => void;
  concentrationTarget: () => ToolDestination | undefined;
  applyConcentration: (minutes: number) => string | undefined;
}

export function toolDetails(title: string, ...children: HTMLElement[]): HTMLDetailsElement {
  const details = element("details", undefined, "hydro-tool");
  details.append(element("summary", title), ...children);
  return details;
}

export function toolField(label: string, value: string, change: (value: string) => void, key: string,
  mode: "text" | "decimal" | "textarea" = "text"): HTMLElement {
  const wrapper = field(label, value, change, mode === "textarea" ? "textarea" : "text", `tool-${key}`);
  if (mode === "decimal") wrapper.querySelector("input")!.inputMode = "decimal";
  return wrapper;
}

export function toolStatus(): HTMLDivElement {
  const status = element("div", undefined, "hydro-tool-status");
  status.setAttribute("role", "status");
  return status;
}

export function issueMessage(issue: ToolIssue, language: Language): string {
  const title = hydroToolIssues[language][issue.issue];
  return issue.detail ? `${title} ${issue.detail}` : title;
}

function settings(labels: readonly (readonly [string, string])[]): HTMLElement {
  const content = element("dl", undefined, "hydro-tool-values");
  for (const [name, value] of labels) content.append(element("dt", name), element("dd", value, "num"));
  return content;
}

const inputLabels = {
  kirpich: { mainChannelLengthM: "kirpichLength", channelSlopeMPerM: "kirpichSlope" },
  "california-culverts": { longestWatercourseLengthM: "californiaLength", basinReliefToOutletM: "californiaRelief" },
  temez: { mainChannelLengthM: "temezLength", channelSlopeMPerM: "temezSlope" },
  giandotti: { mainChannelLengthM: "giandottiLength", basinAreaKm2: "basinAreaKm2", meanElevationAboveOutletM: "meanElevationAboveOutletM" },
  "nrcs-lag": { flowPathLengthM: "flowPathLengthM", meanBasinSlopeMPerM: "meanBasinSlopeMPerM", curveNumber: "curveNumber" },
} satisfies Record<ConcentrationMethod, Partial<Record<keyof ConcentrationInputs, ConcentrationField>>>;

const methods = Object.keys(inputLabels) as ConcentrationMethod[];

export function mountDesignTools(initialLanguage: Language, action: ToolActions) {
  let language = initialLanguage;
  const stormDraft: StormDraft = { durations: "", years: "", intensities: "", source: "", period: "", block: "", total: "", returnPeriod: "" };
  const tcDraft: ConcentrationDraft = {};
  const rationalDraft: RationalDraft = { coefficient: "", intensity: "", area: "" };
  let design: AlternatingBlockStorm | undefined;
  let designIssue: ToolIssue | undefined;
  let rationalResult: ReturnType<typeof calculateRational> | undefined;
  let rationalIssue: ToolIssue | undefined;
  let selected: ConcentrationMethod | "" = "";
  let appliedTc: string | undefined;
  const sources: Partial<Record<ConcentrationGeometryGroup, GeometryOrigin & { fields: ConcentrationField[] }>> = {};
  let stormAdded = false;
  let storm: HTMLDetailsElement;
  let concentration: HTMLDetailsElement;
  let rational: HTMLDetailsElement;
  let updateTarget: () => void;
  const tools = element("div", undefined, "hydro-tool-group");
  const rationalBox = element("div", undefined, "hydro-rational");

  function drawStorm(t: ToolStrings, format: (value: number) => string): HTMLDetailsElement {
    const output = element("div", undefined, "hydro-tool-result");
    output.dataset.testid = "design-storm-result";
    const status = toolStatus();
    const add = button(t.addStorm, () => {
      if (!design) return;
      action.addStorm(design.hyetograph);
      stormAdded = true;
      refresh();
    });
    function refresh() {
      add.disabled = !design || stormAdded;
      status.textContent = designIssue ? issueMessage(designIssue, language) : stormAdded ? t.stormAdded : "";
      output.replaceChildren();
      if (!design) return;
      const { hyetograph: rain, blockDepthsMm } = design;
      const minutes = new Intl.NumberFormat(language, { maximumSignificantDigits: 12 }).format;
      output.append(settings([
        [t.source, rain.source], [t.period, rain.period],
        [t.returnPeriodLabel, `${rain.returnPeriodYears} ${t.yearsUnit}`],
      ]), dataTable([t.start, t.depth, t.intensity], blockDepthsMm.length, i =>
        [minutes(rain.series[i].t_s / 60), format(blockDepthsMm[i]), format(rain.series[i].intensity_mm_h)], t.more));
    }
    const input = (key: keyof StormDraft, title = t[key as keyof ToolStrings], mode?: "textarea" | "decimal") =>
      toolField(title, stormDraft[key], value => {
        stormDraft[key] = value;
        design = undefined;
        designIssue = undefined;
        stormAdded = false;
        refresh();
      }, `storm-${key}`, mode);
    const run = button(t.makeStorm, () => {
      try { design = buildDesignStorm(stormDraft); designIssue = undefined; }
      catch (error) { design = undefined; designIssue = toolIssue(error, "IDF_TABLE_INVALID"); }
      stormAdded = false;
      refresh();
    });
    refresh();
    return toolDetails(t.designStorm, element("p", t.idfHint, "muted"),
      grid(input("durations"), input("years")), input("intensities", t.intensities, "textarea"),
      grid(input("source", t.idfSource), input("period", t.idfPeriod)),
      grid(input("block", t.block, "decimal"), input("total", t.total, "decimal"), input("returnPeriod", t.returnPeriod, "decimal")),
      element("p", t.idfMethod, "muted"), toolActions(run, add), status, output);
  }

  function drawConcentration(t: ToolStrings): HTMLDetailsElement {
    let estimates = calculateConcentration(tcDraft);
    const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 4 }).format;
    const comparisons = element("div", undefined, "hydro-methods");
    const provenance = element("ul", undefined, "hydro-tool-sources muted");
    const controls = new Map<ConcentrationField, HTMLInputElement>();
    function refreshSources() {
      provenance.replaceChildren();
      for (const control of controls.values()) control.removeAttribute("aria-describedby");
      for (const group of Object.keys(sources) as ConcentrationGeometryGroup[]) {
        const item = sources[group];
        if (!item?.fields.length) continue;
        const labels = item.fields.map(field => t[field]).join(", ");
        const label = group === "basin" ? t.basinData : t[group];
        const line = element("li", `${label} · ${t.copiedGeometry} · ${item.source} · ${item.period ?? t.unspecifiedPeriod} (${labels})`);
        line.id = `hydro-geometry-source-${group}`;
        for (const field of item.fields) controls.get(field)?.setAttribute("aria-describedby", line.id);
        provenance.append(line);
      }
      const manual = [...controls.values()].filter(control => control.value.trim() && !control.hasAttribute("aria-describedby"));
      if (manual.length) {
        const line = element("li", provenance.childElementCount ? t.otherManualInputs : t.manualInputs);
        line.id = "hydro-manual-source";
        for (const control of manual) control.setAttribute("aria-describedby", line.id);
        provenance.append(line);
      }
    }
    const results = new Map<ConcentrationMethod, HTMLElement>();
    const status = toolStatus();
    const target = element("p", undefined, "muted");
    const apply = button(t.applyTc, () => {
      const minutes = selected ? estimates[selected].minutes : null;
      if (minutes === null || !valid(minutes)) return;
      appliedTc = action.applyConcentration(minutes);
      refreshTarget();
    });
    const picker = choice(t.pickMethod, selected, [["", t.choose], ...methods.map(method => [method, t[method]] as const)],
      method => { selected = method; appliedTc = undefined; refreshTarget(); }, "tool-tc-method");
    function valid(minutes: number): boolean { return Number.isFinite(minutes) && minutes > 0; }
    function refreshTarget() {
      const destination = action.concentrationTarget();
      target.textContent = destination ? `${t.target} · ${destination.label}${destination.ready ? "" : ` · ${t.chooseTransform}`}` : t.selectBasin;
      const value = selected ? estimates[selected].minutes : null;
      apply.disabled = !destination?.ready || value === null || !valid(value);
      status.textContent = appliedTc ? `${t.appliedTc} ${appliedTc}.` : "";
    }
    function refreshEstimates() {
      estimates = calculateConcentration(tcDraft);
      for (const [method, result] of results) {
        const { minutes, missingInputs, invalidInputs } = estimates[method];
        const labels: Partial<Record<keyof ConcentrationInputs, ConcentrationField>> = inputLabels[method];
        const describe = (keys: readonly (keyof ConcentrationInputs)[]) => keys.map(key => t[labels[key]!]).join(", ");
        const messages = [];
        if (missingInputs.length) messages.push(`${t.missing} · ${describe(missingInputs)}`);
        if (invalidInputs.length) messages.push(`${t.invalid} · ${describe(invalidInputs)}`);
        if (minutes !== null) messages.push(valid(minutes) ? `${format(minutes)} min` : t.concentrationUnavailable);
        result.classList.toggle("num", minutes !== null && valid(minutes));
        result.textContent = messages.join(". ");
      }
      refreshTarget();
    }
    for (const method of methods) {
      const card = element("fieldset", undefined, "hydro-method");
      const output = element("p", undefined, "hydro-tool-estimate");
      output.setAttribute("role", "status");
      results.set(method, output);
      const fields = (Object.values(inputLabels[method]) as ConcentrationField[]).map(key => {
        const wrapper = toolField(t[key], tcDraft[key] ?? "", value => {
          tcDraft[key] = value;
          appliedTc = undefined;
          for (const item of Object.values(sources)) item.fields = item.fields.filter(field => field !== key);
          refreshSources();
          refreshEstimates();
        }, `tc-${key}`, "decimal");
        controls.set(key, wrapper.querySelector("input")!);
        return wrapper;
      });
      const citations = element("ul");
      for (const citation of estimates[method].citations) {
        const item = element("li");
        if (citation.url) {
          const link = element("a", citation.text);
          link.href = citation.url;
          item.append(link);
        } else item.textContent = citation.text;
        citations.append(item);
      }
      card.append(element("legend", t[method]), grid(...fields), output,
        element("p", concentrationNotes[language][method], "muted"), citations);
      comparisons.append(card);
    }
    updateTarget = refreshTarget;
    refreshEstimates();
    refreshSources();
    return toolDetails(t.concentration, element("p", t.historicUnverified, "muted"),
      provenance, comparisons, picker, target, toolActions(apply), status);
  }

  function drawRational(t: ToolStrings, format: (value: number) => string): HTMLDetailsElement {
    const status = toolStatus();
    const output = element("div", undefined, "hydro-tool-result");
    output.dataset.testid = "rational-result";
    function refresh() {
      status.textContent = rationalIssue ? issueMessage(rationalIssue, language) : "";
      output.replaceChildren();
      if (!rationalResult) return;
      const { peak, coefficient, intensity, area } = rationalResult;
      output.append(settings([
        [t.rationalPeak, `${format(peak)} m³/s`], [t.coefficient, format(coefficient)],
        [t.rationalIntensity, `${format(intensity)} mm/h`], [t.rationalArea, `${format(area)} km²`],
      ]), element("p", t.manualInputs, "muted"));
    }
    const input = (key: keyof RationalDraft, label: string) => toolField(label, rationalDraft[key], value => {
      rationalDraft[key] = value;
      rationalResult = undefined;
      rationalIssue = undefined;
      refresh();
    }, `rational-${key}`, "decimal");
    const run = button(t.calculateRational, () => {
      try { rationalResult = calculateRational(rationalDraft); rationalIssue = undefined; }
      catch (error) { rationalResult = undefined; rationalIssue = toolIssue(error, "RATIONAL_INPUT_INVALID"); }
      refresh();
    });
    const citation = element("a", t.rationalCitation);
    citation.href = "https://www.fhwa.dot.gov/engineering/hydraulics/pubs/hif24007.pdf";
    refresh();
    return toolDetails(t.rational, element("p", t.rationalLimits, "muted"),
      grid(input("coefficient", t.coefficient), input("intensity", t.rationalIntensity), input("area", t.rationalArea)),
      citation, toolActions(run), status, output);
  }

  function draw() {
    const t = hydroToolStrings[language];
    const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 4 }).format;
    const open = [storm?.open, concentration?.open, rational?.open];
    storm = drawStorm(t, format);
    concentration = drawConcentration(t);
    rational = drawRational(t, format);
    [storm, concentration, rational].forEach((item, index) => { item.open = Boolean(open[index]); });
    tools.replaceChildren(storm, concentration);
    rationalBox.replaceChildren(rational);
  }

  draw();
  return {
    tools, rationalBox,
    resetCase() {
      appliedTc = undefined;
      stormAdded = false;
      draw();
    },
    refreshTarget() { updateTarget(); },
    openStorm() {
      storm.open = true;
      storm.querySelector("summary")?.focus();
    },
    openConcentration() {
      concentration.open = true;
      concentration.querySelector("summary")?.focus();
    },
    useGeometry(group: ConcentrationGeometryGroup, inputs: ConcentrationDraft, origin: GeometryOrigin) {
      sources[group] = { ...origin, fields: replaceConcentrationGeometry(tcDraft, group, inputs) };
      appliedTc = undefined;
      draw();
      concentration.open = true;
      concentration.querySelector("summary")?.focus();
    },
    update(next: Language) { language = next; draw(); },
  };
}

export function toolActions(...children: HTMLElement[]): HTMLElement {
  const wrapper = element("div", undefined, "channel-actions");
  wrapper.append(...children);
  return wrapper;
}
