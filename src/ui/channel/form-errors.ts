import type { ChannelIssue } from "../../results/channel-controller";
import { element } from "../dom";
import { channelIssues, channelStrings, type Language } from "../i18n";

type Label = keyof typeof channelStrings.en;

const labels: Readonly<Record<string, Label>> = {
  kind: "case", version: "case", name: "name", provenance: "provenance",
  geometry: "geometry", "geometry.kind": "geometryType", "geometry.shape": "shape",
  "geometry.baseWidth": "baseWidth", "geometry.wallHeight": "wallHeight",
  "geometry.leftSlope": "leftSlope", "geometry.rightSlope": "rightSlope", "geometry.n": "manning",
  "geometry.sections": "surveyed", "geometry.sections[]": "section",
  "geometry.sections[].chainage": "chainage", "geometry.sections[].length": "length",
  "geometry.sections[].leftBank": "leftBank", "geometry.sections[].rightBank": "rightBank",
  "geometry.sections[].points": "points", "geometry.sections[].points[]": "points",
  "geometry.sections[].points[].s": "pointStation", "geometry.sections[].points[].z": "pointElevation",
  "geometry.sections[].roughness": "intervals", "geometry.sections[].roughness[]": "intervals",
  "geometry.sections[].roughness[].start": "intervalStart", "geometry.sections[].roughness[].end": "intervalEnd",
  "geometry.sections[].roughness[].n": "manning",
  bed: "bed", "bed.kind": "bedMode", "bed.upstreamInvert": "upstreamInvert",
  "bed.reaches": "reaches", "bed.reaches[]": "reaches",
  "bed.reaches[].length": "length", "bed.reaches[].slope": "bedSlope",
  "bed.elevations": "sectionElevations", "bed.elevations[0]": "upstreamInvert", "bed.elevations[]": "bedElevation",
  "bed.downstreamLengths": "length", "bed.downstreamLengths[]": "length",
  spacing: "spacing", discharges: "discharge", "discharges[]": "discharge", regime: "regime",
  boundaries: "flow", "boundaries.upstream": "upstreamBoundary", "boundaries.upstream.kind": "upstreamBoundary",
  "boundaries.downstream": "downstreamBoundary", "boundaries.downstream.kind": "downstreamBoundary",
  "boundaries.upstream.stage": "stage", "boundaries.downstream.stage": "stage",
  "boundaries.upstream.slope": "normalSlope", "boundaries.downstream.slope": "normalSlope",
  solver: "advanced", "solver.frictionMethod": "friction",
  "solver.contractionCoefficient": "contraction", "solver.expansionCoefficient": "expansion",
  bedSlope: "bedSlope", startDepth: "startDepth", endDepth: "endDepth", steps: "steps",
};

function issueText({ code, path }: ChannelIssue, language: Language): string {
  return code === "CASE_STRING" && path === "name" ? channelStrings[language].caseNameRequired : channelIssues[language][code];
}

export function issueMessage(issue: ChannelIssue, language: Language): HTMLSpanElement {
  const { path } = issue;
  const t = channelStrings[language];
  const message = issueText(issue, language);
  if (path === "$") return element("span", message);
  if (Object.hasOwn(labels, path)) return element("span", `${t[labels[path]]}: ${message}`);
  // Imported files may contain an unsupported property inside a known group.
  const parts = path.replace(/\[\d+\]/g, "[]").split(".");
  while (parts.length) {
    const key = parts.join(".");
    if (Object.hasOwn(labels, key)) return element("span", `${t[labels[key]]}: ${message}`);
    parts.pop();
  }
  return element("span", `${t.case}: ${message}`);
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Mark the editable field or the first control in an affected group. */
export function markFieldIssue(form: HTMLElement, issue: ChannelIssue, language: Language): Control | undefined {
  const path = issue.path.replace(/^(boundaries\.(?:upstream|downstream))\.kind$/, "$1");
  const inputs = Array.from(form.querySelectorAll<Control>(".channel-field [data-channel-focus]"));
  const exact = inputs.find(input => input.dataset.channelFocus === path);
  const control = exact ?? inputs.find(({ dataset: { channelFocus } }) =>
    channelFocus?.startsWith(`${path}.`) || channelFocus?.startsWith(`${path}[`));
  const field = control?.closest(".channel-field");
  if (!control || !field) return;
  const error = element("span", issueText(issue, language), "channel-field-error");
  error.id = `${control.id}-error`;
  control.setAttribute("aria-invalid", "true");
  control.setAttribute("aria-describedby", error.id);
  field.append(error);
  return control;
}

export function clearFieldIssue(form: HTMLElement): void {
  const control = form.querySelector('[aria-invalid="true"]');
  control?.removeAttribute("aria-invalid");
  control?.removeAttribute("aria-describedby");
  form.querySelector(".channel-field-error")?.remove();
}
