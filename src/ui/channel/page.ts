import type { ChannelCase } from "../../channel";
import {
  createChannelController, type ChannelIssue, type ChannelRunState, type ChannelSolveOutcome,
} from "../../results/channel-controller";
import { element } from "../dom";
import { channelStrings, dictionaries, type Language } from "../i18n";
import { button, choice, download, field, grid } from "./controls";
import { channelDraft, channelInput, numberValue } from "./draft";
import { channelEditor } from "./editor";
import { clearFieldIssue, issueMessage, markFieldIssue } from "./form-errors";
import { profileView, worksheetTable } from "./profile-view";
import { attachDropZone } from "../drop-zone";

function solveInWorker(channelCase: ChannelCase, signal: AbortSignal): Promise<ChannelSolveOutcome> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./solve-worker.ts", import.meta.url), { type: "module" });
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<ChannelSolveOutcome>) => {
      finish();
      resolve(data);
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error("Invalid channel worker response"));
    };
    try {
      worker.postMessage(channelCase);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

export function mountChannel(initialLanguage: Language) {
  const controller = createChannelController(solveInWorker);
  let language = initialLanguage;
  let draft = channelDraft();
  let advancedOpen = false;
  let revision = 0;
  let loadingCase = false;
  let draftIssue: ChannelIssue | undefined;
  const settings = { bedSlope: "", startDepth: "", endDepth: "", steps: "" };
  let worksheet: ReturnType<typeof controller.worksheet> | undefined;

  const view = element("main", undefined, "channel-page");
  const header = element("div", undefined, "channel-heading");
  const editor = element("div");
  const status = element("div", undefined, "channel-status");
  status.setAttribute("role", "status");
  const results = element("div", undefined, "channel-results");
  const resultsColumn = element("section", undefined, "card channel-results-column");
  resultsColumn.setAttribute("aria-labelledby", "channel-results-heading");
  resultsColumn.append(status, results);
  const workspace = element("div", undefined, "channel-workspace");
  workspace.append(editor, resultsColumn);
  view.append(header, workspace);

  function edit(): void {
    revision++;
    controller.edit();
  }

  function drawEditor(focus?: string): void {
    editor.dataset.dropLabel = channelStrings[language].dropCase;
    const active = focus ?? (editor.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.channelFocus : undefined);
    editor.replaceChildren(channelEditor(draft, language, advancedOpen, {
      edit,
      redraw: drawEditor,
      load: (file) => { void load(file); },
      save: () => {
        const file = controller.caseDownload(channelInput(draft));
        if (file) download(file, "application/json;charset=utf-8");
      },
      run: () => {
        if (controller.state.phase === "running") return;
        revision++;
        void controller.run(channelInput(draft));
      },
      setAdvanced: (open) => { advancedOpen = open; },
    }));
    if (active) {
      const control = Array.from(editor.querySelectorAll<HTMLElement>("[data-channel-focus]"))
        .find((node) => node.dataset.channelFocus === active);
      control?.focus();
    }
  }

  async function load(file: File): Promise<void> {
    const pending = ++revision;
    let text: string;
    try {
      text = await file.text();
    } catch {
      if (pending === revision) controller.reportIssue({ code: "CHANNEL_FILE", path: "$" });
      return;
    }
    if (pending !== revision) return;
    // Invalid imported data belongs to the file, independently of the current editor.
    loadingCase = true;
    const channelCase = controller.load(text);
    loadingCase = false;
    if (channelCase) {
      draft = channelDraft(channelCase);
      drawEditor("name");
    }
  }

  attachDropZone(editor, {
    accept: (file) => file.name.toLowerCase().endsWith(".json"),
    onFiles: (files) => { void load(files[0]); },
    isDisabled: () => loadingCase || controller.state.phase === "running",
    label: () => channelStrings[language].dropCase,
  });

  function worksheetPanel(): HTMLElement {
    const t = channelStrings[language];
    const body = element("div", undefined, "channel-worksheet-result");
    const announce = element("div");
    announce.setAttribute("role", "status");
    function drawWorksheet() {
      announce.replaceChildren();
      body.replaceChildren();
      if (worksheet?.ok) {
        const file = worksheet.download;
        announce.textContent = t.worksheetDone;
        body.append(worksheetTable(worksheet.rows, language), button(t.worksheetCsv, () => download(file, "text/csv;charset=utf-8")));
      } else if (worksheet) {
        announce.append(issueMessage(worksheet.issue, language));
      }
    }

    const form = element("form", undefined, "channel-worksheet");
    form.noValidate = true;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      worksheet = controller.worksheet({
        bedSlope: numberValue(settings.bedSlope), startDepth: numberValue(settings.startDepth),
        endDepth: numberValue(settings.endDepth), steps: numberValue(settings.steps),
      });
      drawWorksheet();
    });
    form.append(element("h3", t.worksheet), element("p", t.worksheetHint, "muted"),
      grid(...(["bedSlope", "startDepth", "endDepth", "steps"] as const).map((key) =>
        field(t[key], settings[key], (value) => {
          settings[key] = value;
          if (worksheet) {
            worksheet = undefined;
            drawWorksheet();
          }
        }, "number", `worksheet-${key}`))),
      button(t.calculateWorksheet, undefined, true), announce, body);
    drawWorksheet();
    return form;
  }

  function drawResults(state: ChannelRunState): void {
    const t = channelStrings[language];
    const title = element("h2", t.results);
    title.id = "channel-results-heading";
    results.replaceChildren(title);
    if (state.phase !== "done") {
      const empty = element("div", undefined, "channel-empty");
      empty.append(element("h3", t.emptyTitle), element("p", t.empty, "muted"));
      results.append(empty);
      return;
    }
    const { results: profiles, index, channelCase } = state;
    const result = profiles[index];
    const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 17 });
    const source = element("div", undefined, "notice channel-source");
    const sourceLine = element("p");
    sourceLine.append(element("strong", channelCase.name), " · ", t.userData, " ",
      element("span", channelCase.provenance.trim() ? channelCase.provenance : t.unspecifiedProvenance, "channel-citation"));
    source.append(sourceLine, element("p", t.notice));
    const picker = choice(t.discharge, String(index),
      profiles.map(({ discharge }, i) => [String(i), format.format(discharge)]),
      (value) => {
        controller.select(Number(value));
        results.querySelector("select")?.focus();
      }, "results-discharge");
    picker.classList.add("channel-discharge-picker");
    const csv = button(t.downloadCsv, () => {
      const file = controller.profileDownload(language);
      if (file) download(file, "text/csv;charset=utf-8");
    });
    const actions = element("div", undefined, "channel-actions channel-result-actions");
    actions.append(picker, csv);
    results.append(source, actions, profileView(result, language));
    if (channelCase.geometry.kind === "prismatic") results.append(worksheetPanel());
  }

  function drawState(state: ChannelRunState, revealError = false): void {
    const t = channelStrings[language];
    clearFieldIssue(editor);
    const invalid = draftIssue && markFieldIssue(editor, draftIssue, language);
    const message = state.phase === "error" ? issueMessage(state.issue, language)
      : state.phase === "running" ? t.running : state.phase === "done" ? t.done : "";
    if (message) status.replaceChildren(message);
    else status.replaceChildren();
    status.classList.toggle("notice", Boolean(message));
    const submit = editor.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (state.phase === "running") submit?.setAttribute("aria-disabled", "true");
    else submit?.removeAttribute("aria-disabled");
    drawResults(state);
    if (invalid) {
      const details = invalid.closest("details");
      if (details) details.open = true;
      if (revealError) invalid.focus();
    } else if (revealError && state.phase === "error") {
      status.scrollIntoView({ block: "nearest" });
    }
  }

  function drawHeading(): void {
    const t = channelStrings[language];
    header.replaceChildren(element("h1", dictionaries[language].channel), element("p", t.intro),
      element("p", t.notice, "muted"));
  }

  drawHeading();
  drawEditor();
  controller.subscribe((state) => {
    worksheet = undefined;
    draftIssue = state.phase === "error" && !loadingCase ? state.issue : undefined;
    drawState(state, true);
  });

  return {
    view,
    update(next: Language): void {
      if (language === next) return;
      language = next;
      drawHeading();
      drawEditor();
      drawState(controller.state);
    },
  };
}
