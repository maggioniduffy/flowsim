import type { HydroCaseV0, HydroRunWarning } from "../../hydro";
import { createHydroController, MAX_HYDRO_FILE_BYTES, type HydroIssue, type HydroSolve } from "../../results/hydro-controller";
import { dictionaries, type Language } from "../i18n";
import { hydroIssues, hydroStrings } from "../hydrology-i18n";
import { element } from "../dom";
import { button, download } from "../channel/controls";
import { clearFieldIssue } from "../channel/form-errors";
import { attachDropZone } from "../drop-zone";
import { draftInput, hydroDraft, syntheticCase, type ElementDraft } from "./draft";
import { draftItemName, drawing, hydroEditor, refreshDraftLabels } from "./editor";
import { hydroResults, type ResultSelection } from "./results";
import type { HydroWorkerInput } from "./solve-worker";

const solveInWorker: HydroSolve = (input, scenarioIds, signal) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL("./solve-worker.ts", import.meta.url), { type: "module" });
  function finish() {
    worker.terminate();
    signal.removeEventListener("abort", abort);
  }
  function abort() {
    finish();
    reject(signal.reason);
  }
  signal.addEventListener("abort", abort, { once: true });
  worker.onmessage = ({ data }: MessageEvent<Awaited<ReturnType<HydroSolve>>>) => { finish(); resolve(data); };
  worker.onerror = (event) => { finish(); reject(event.error ?? new Error(event.message)); };
  worker.onmessageerror = () => { finish(); reject(new Error("Invalid hydrology worker response")); };
  try {
    worker.postMessage({ input, scenarioIds } satisfies HydroWorkerInput);
  } catch (error) {
    finish();
    reject(error);
  }
});

function controls(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-channel-focus]"));
}

function findField(root: HTMLElement, path: string): HTMLElement | undefined {
  const inputs = controls(root);
  return inputs.find(input => input.dataset.channelFocus === path)
    ?? inputs.find(input => input.dataset.channelFocus?.startsWith(`${path}.`)
      || input.dataset.channelFocus?.startsWith(`${path}[`));
}

export function mountHydrology(initialLanguage: Language) {
  const controller = createHydroController(solveInWorker);
  let language = initialLanguage;
  let draft = hydroDraft();
  let revision = 0;
  let message = "";
  let loadedCase = false;
  let afterCancel = false;
  let diagramSignature = "";
  let resultDraft: typeof draft | undefined;
  let chartLayout: AbortController | undefined;
  const selection = {
    diagram: true, kind: "" as ElementDraft["kind"] | "", compared: new Set<string>(),
    element: undefined as string | undefined, rain: undefined as string | undefined, scenario: undefined as string | undefined,
  };
  const current: ResultSelection = { rainRun: 0, exportRun: 0 };

  const view = element("main", undefined, "channel-page hydro-page");
  const heading = element("div", undefined, "channel-heading");
  const notice = element("p", undefined, "hydro-notice");
  const workspace = element("div", undefined, "channel-workspace hydro-workspace");
  const form = element("form", undefined, "card channel-editor hydro-editor");
  form.noValidate = true;
  const editor = element("div", undefined, "hydro-editor-fields");
  const formActions = element("div", undefined, "channel-actions");
  const submit = button("", undefined, true);
  const cancel = button("", () => {
    afterCancel = true;
    controller.cancel();
    submit.focus();
  });
  const formStatus = element("div", undefined, "hydro-status");
  formStatus.setAttribute("role", "status");
  const issueStatus = element("div", undefined, "hydro-status");
  issueStatus.setAttribute("role", "alert");
  formActions.append(submit, cancel);
  form.append(editor, formActions, formStatus, issueStatus);

  const resultsPanel = element("section", undefined, "card hydro-results-column");
  resultsPanel.setAttribute("aria-labelledby", "hydro-results-heading");
  const resultTitle = element("h2");
  resultTitle.id = "hydro-results-heading";
  const stale = element("p", undefined, "notice");
  stale.setAttribute("role", "status");
  const resultWarnings = element("ul", undefined, "notice hydro-warnings");
  const results = element("div", undefined, "channel-results hydro-results");
  resultsPanel.append(resultTitle, stale, resultWarnings, results);
  workspace.append(form, resultsPanel);
  view.append(heading, notice, workspace);
  form.addEventListener("focusin", ({ target }) => {
    if (target instanceof HTMLElement && target.getBoundingClientRect().top < notice.getBoundingClientRect().bottom) {
      target.scrollIntoView({ block: "start" });
    }
  });

  function report(text: string): void {
    message = text;
    drawStatus();
  }

  function edit(renamed = false): void {
    revision++;
    message = "";
    afterCancel = false;
    controller.edit();
    refreshDiagram();
    if (renamed) {
      refreshDraftLabels(editor);
      if (resultDraft === draft) drawResults();
    }
  }

  function compare(): void {
    revision++;
    controller.edit();
  }

  function selectElement(id: string, focus?: string): void {
    selection.element = id;
    current.element = id;
    drawEditor(focus);
    drawResults();
  }

  function refreshDiagram(force = false): void {
    const signature = JSON.stringify(draft.elements.map(({ id, name, downstream }) => [id, name, downstream]));
    if (!force && diagramSignature === signature) return;
    diagramSignature = signature;
    editor.querySelector("[data-hydro-network]")?.replaceChildren(
      drawing(draft, selection, hydroStrings[language], selectElement));
  }

  function focusControl(root: HTMLElement, key?: string): void {
    if (key) Array.from(root.querySelectorAll<HTMLElement>("[data-channel-focus]"))
      .find(node => node.dataset.channelFocus === key)?.focus();
  }

  function drawEditor(focus?: string): void {
    const active = focus ?? (editor.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.channelFocus : undefined);
    editor.replaceChildren(...hydroEditor(draft, selection, hydroStrings[language], {
      edit, redraw: drawEditor, report, compare, selectElement,
    }));
    refreshDiagram(true);
    focusControl(editor, active);
    drawStatus();
  }

  function replaceDraft(input: HydroCaseV0, example: boolean): void {
    draft = hydroDraft(input);
    selection.rain = draft.hyetographs[0]?.id;
    selection.scenario = draft.scenarios[0]?.id;
    selection.element = draft.elements.find(({ kind }) => kind === "outlet")?.id;
    current.element = selection.element;
    current.rain = undefined;
    selection.kind = "";
    selection.compared = new Set(example && selection.scenario ? [selection.scenario] : []);
    edit();
    drawEditor("name");
    drawResults();
  }

  async function load(file: File): Promise<void> {
    const pending = ++revision;
    message = "";
    if (file.size > MAX_HYDRO_FILE_BYTES) {
      controller.reportFile("HYDRO_FILE_SIZE");
      return;
    }
    try {
      const text = await file.text();
      if (revision !== pending) return;
      loadedCase = true;
      const validated = controller.load(text);
      loadedCase = false;
      if (validated) replaceDraft(validated, false);
    } catch {
      if (revision === pending) controller.reportFile("HYDRO_FILE");
    }
  }

  function drawHeading(): void {
    const t = hydroStrings[language];
    const loadFile = element("input");
    loadFile.type = "file";
    loadFile.id = "hydro-load";
    loadFile.accept = ".json,application/json";
    loadFile.className = "visually-hidden";
    loadFile.enterKeyHint = "go";
    loadFile.addEventListener("change", () => {
      if (loadFile.files?.[0]) void load(loadFile.files[0]);
      loadFile.value = "";
    });
    const fileActions = element("div", undefined, "channel-actions hydro-file-actions");
    fileActions.append(button(t.loadExample, () => replaceDraft(syntheticCase(language), true)));
    const open = button(t.load, () => loadFile.click());
    loadFile.tabIndex = -1;
    const save = button(t.save, () => {
      const file = controller.save(draftInput(draft));
      if (file) download(file, "application/json;charset=utf-8");
    });
    const label = element("label", t.load, "visually-hidden");
    label.htmlFor = loadFile.id;
    fileActions.append(open, label, loadFile, save);
    notice.textContent = t.notice;
    heading.replaceChildren(element("h1", dictionaries[language].hydrology), element("p", t.intro), fileActions);
  }

  function fieldForIssue(issue: HydroIssue): HTMLElement | undefined {
    const path = issue.path;
    const aliases: Record<string, string> = { elements: "new-element-kind", hyetographs: "rain-picker", scenarios: "scenario-picker" };
    const idPath = path.replace(/^(elements\[\d+\])\.id$/, "$1.name");
    const lookup = aliases[path] ?? idPath;
    return findField(form, lookup)
      ?? findField(form, lookup.replace(/\.[^.[]+$/, ""));
  }

  function revealIssue(issue: HydroIssue): void {
    const target = /^(elements|hyetographs|scenarios)\[(\d+)\]/.exec(issue.path);
    if (target) {
      const index = Number(target[2]);
      if (target[1] === "elements") selection.element = draft.elements[index]?.id;
      if (target[1] === "hyetographs") selection.rain = draft.hyetographs[index]?.id;
      if (target[1] === "scenarios") selection.scenario = draft.scenarios[index]?.id;
      drawEditor();
    }
    const control = fieldForIssue(issue);
    if (control) {
      control.focus({ preventScroll: true });
      control.scrollIntoView({ block: "nearest" });
    }
    else issueStatus.scrollIntoView({ block: "nearest" });
  }

  function scopedWarning(warning: HydroRunWarning, caseData: HydroCaseV0, scenarioId: string | undefined) {
    const t = hydroStrings[language];
    const number = new Intl.NumberFormat(language, { maximumSignificantDigits: 6 });
    const minutes = (n: number) => `${number.format(n)} min`;
    const index = "elementId" in warning ? caseData.elements.findIndex(({ id }) => id === warning.elementId) : -1;
    const basin = caseData.elements[index];
    const scenario = caseData.scenarios.find(({ id }) => id === scenarioId);
    const tag = [scenario?.name, basin?.name].filter(Boolean).join(" · ");
    let path = "$";
    let text: string;
    switch (warning.code) {
      case "uh-time-step-too-coarse":
        path = "control.timeStepMinutes";
        text = `${t.uhWarning} Δt ${minutes(warning.stepMinutes)} · ≤ ${minutes(warning.limitMinutes)}`;
        break;
      case "muskingum-stability": {
        const override = scenario?.overrides.findIndex(({ element }) => element === basin?.id) ?? -1;
        const routing = scenario?.overrides[override]?.routing;
        path = scenario && routing ? `scenarios[${caseData.scenarios.indexOf(scenario)}].overrides[${override}].routing.k.value`
          : `elements[${index}].routing.k.value`;
        text = `${t.muskingumWarning} Δt ${minutes(warning.timeStepMinutes)} · ${minutes(warning.minTimeStepMinutes)}–${minutes(warning.maxTimeStepMinutes)}`;
        break;
      }
      case "mass-balance":
        text = `${t.balanceWarning} ${number.format(warning.relativeError * 100)} %`;
        break;
      case "event-not-receded":
        path = "control.end";
        text = `${t.remainingWarning} ${number.format(warning.remainingFraction * 100)} %`;
        break;
    }
    return { path, text: tag ? `${tag} · ${text}` : text };
  }

  function drawWarnings(): void {
    form.querySelectorAll(".hydro-field-warning").forEach(node => node.remove());
    for (const input of form.querySelectorAll<HTMLElement>("[aria-describedby]")) {
      const prior = input.getAttribute("aria-describedby")?.split(" ");
      if (!prior?.some(id => id.endsWith("-warning"))) continue;
      const described = prior.filter(id => !id.endsWith("-warning"));
      if (described?.length) input.setAttribute("aria-describedby", described.join(" "));
      else input.removeAttribute("aria-describedby");
    }
    resultWarnings.replaceChildren();
    const { result, outdated } = controller.state;
    if (!result || outdated) return;
    const { caseData, runs } = result;
    for (const run of runs) {
      for (const warning of run.warnings) {
        const { path, text } = scopedWarning(warning, caseData, run.scenario?.id);
        const input = findField(form, path);
        const wrapper = input?.closest(".channel-field");
        if (input && wrapper) {
          const id = `${input.id}-${wrapper.querySelectorAll(".hydro-field-warning").length}-warning`;
          const line = element("span", text, "hydro-field-warning");
          line.id = id;
          const described = input.getAttribute("aria-describedby");
          input.setAttribute("aria-describedby", described ? `${described} ${id}` : id);
          wrapper.append(line);
        } else resultWarnings.append(element("li", text));
      }
    }
  }

  function issueText({ code, path }: HydroIssue): string {
    const t = hydroStrings[language];
    if (code === "CASE_REQUIRED" && /\.overrides\[\d+\]$/.test(path)) return t.needOverride;
    if (code === "CASE_HYETOGRAPH") {
      if (path.endsWith(".source")) return t.rainSourceError;
      if (path.endsWith(".durationS")) return t.rainDurationError;
      if (path.endsWith(".returnPeriodYears")) return t.rainPeriodError;
      if (path.endsWith(".series")) return t.needRainBlock;
      if (path.endsWith(".t_s")) return t.rainStartError;
      if (path.endsWith(".intensity_mm_h")) return t.rainAmountError;
    }
    return hydroIssues[language][code];
  }

  function drawStatus(): void {
    const t = hydroStrings[language];
    const { running, result, outdated, issue, issueOrigin } = controller.state;
    submit.textContent = t.run;
    submit.disabled = running;
    cancel.textContent = t.cancel;
    cancel.hidden = !running;
    formStatus.textContent = running ? t.running : result && !outdated && !afterCancel ? t.done : "";
    stale.textContent = t.outdated;
    stale.hidden = !outdated;
    clearFieldIssue(form);
    const text = issue ? issueText(issue) : message;
    const input = issue && issueOrigin === "draft" ? fieldForIssue(issue) : undefined;
    const wrapper = input?.closest(".channel-field, .hydro-check");
    if (input && wrapper && text) {
      const inline = element("span", text, "channel-field-error");
      inline.id = `hydro-${input.dataset.channelFocus}-error`;
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", inline.id);
      wrapper.append(inline);
    }
    issueStatus.textContent = issueOrigin === "file" && issue?.path !== "$" ? `${text} (${issue?.path})` : text;
    issueStatus.classList.toggle("visually-hidden", Boolean(wrapper));
    drawWarnings();
  }

  function drawResults(focus?: string): void {
    const t = hydroStrings[language];
    resultTitle.textContent = t.results;
    const { result } = controller.state;
    chartLayout?.abort();
    if (result) {
      chartLayout = new AbortController();
      if (current.exportRun >= result.runs.length) current.exportRun = 0;
      if (current.rainRun >= result.runs.length) current.rainRun = 0;
      const liveDraft = resultDraft === draft ? draft : undefined;
      const scroll = resultsPanel.scrollTop;
      results.replaceChildren(...hydroResults(result, current, language, controller, drawResults, chartLayout.signal,
        liveDraft && ((collection, id, fallback) => {
          const item = liveDraft[collection].find(entry => entry.id === id);
          return item ? draftItemName(liveDraft, item, t) : fallback;
        })));
      resultsPanel.scrollTop = scroll;
    } else results.replaceChildren(element("p", t.emptyResults, "channel-empty muted"));
    focusControl(results, focus);
  }

  attachDropZone(form, {
    accept: file => file.name.toLowerCase().endsWith(".json"),
    onFiles: files => { void load(files[0]); },
    isDisabled: () => false,
    label: () => hydroStrings[language].drop,
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (controller.state.running) return;
    revision++;
    afterCancel = false;
    message = "";
    void controller.run(draftInput(draft), [...selection.compared]);
  });

  let lastResult = controller.state.result;
  let lastIssue = controller.state.issue;
  controller.subscribe(state => {
    const changed = state.result !== lastResult;
    const newIssue = state.issue && state.issue !== lastIssue;
    lastResult = state.result;
    lastIssue = state.issue;
    if (changed) {
      resultDraft = draft;
      drawResults();
    }
    if (newIssue && state.issue && state.issueOrigin === "draft" && !loadedCase) revealIssue(state.issue);
    drawStatus();
  });
  drawHeading();
  drawEditor();
  drawResults();

  return {
    view,
    update(next: Language): void {
      if (next === language) return;
      language = next;
      message = "";
      drawHeading();
      drawEditor();
      drawResults();
    },
  };
}
