import {
  ChannelCaseRangeError, DepthRangeError, SectionRangeError, channelProfileCsv, directStepWorksheet,
  directStepWorksheetCsv, parseChannelCase, runChannelCase, serializeChannelCase,
  type ChannelCase, type ChannelCaseErrorCode, type ChannelCaseResult, type ChannelCsvLanguage,
  type DepthErrorCode, type DirectStepInput, type DirectStepRow,
} from "../channel";

export type ChannelIssueCode = ChannelCaseErrorCode | DepthErrorCode
  | "CHANNEL_RUN" | "CHANNEL_FILE" | "WORKSHEET_DEPTHS" | "WORKSHEET_STEPS" | "WORKSHEET_UNAVAILABLE"
  | "WORKSHEET_RUN";
export type ChannelIssue = Readonly<{ code: ChannelIssueCode; path: string }>;

export type ChannelRunState =
  | Readonly<{ phase: "idle" | "running" }>
  | Readonly<{ phase: "error"; issue: ChannelIssue }>
  | Readonly<{ phase: "done"; channelCase: ChannelCase; results: readonly ChannelCaseResult[]; index: number }>;

type ChannelFile = Readonly<{ name: string; content: string }>;
type WorksheetSettings = Omit<DirectStepInput, "geometry" | "discharge">;
type WorksheetOutcome =
  | Readonly<{ ok: true; rows: readonly DirectStepRow[]; download: ChannelFile }>
  | Readonly<{ ok: false; issue: ChannelIssue }>;

export type ChannelSolveOutcome = ChannelCaseResult[] | { issue: ChannelIssue };
type Solver = (input: ChannelCase, signal: AbortSignal) => ChannelSolveOutcome | Promise<ChannelSolveOutcome>;

export function channelIssue(error: unknown, fallback: ChannelIssueCode = "CHANNEL_RUN"): ChannelIssue {
  if (error instanceof ChannelCaseRangeError) return { code: error.code, path: error.path };
  if (error instanceof SectionRangeError || error instanceof DepthRangeError) return { code: error.code, path: "$" };
  return { code: fallback, path: "$" };
}

function fileStem(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "channel";
}

function profileStem(channelCase: ChannelCase, discharge: number): string {
  return `${fileStem(channelCase.name)}-q${discharge}`;
}

/** Validate editor and file input, own the current result, and prepare export files. */
export function createChannelController(solve: Solver = runChannelCase) {
  let state: ChannelRunState = { phase: "idle" };
  let active: AbortController | undefined;
  const listeners = new Set<(snapshot: ChannelRunState) => void>();

  function publish(snapshot: ChannelRunState): void {
    state = snapshot;
    for (const listener of listeners) listener(snapshot);
  }

  function stopRun(): void {
    active?.abort();
    active = undefined;
  }

  function reportIssue(issue: ChannelIssue): void {
    stopRun();
    publish({ phase: "error", issue });
  }

  function validate(input: unknown): ChannelCase | undefined {
    try {
      return parseChannelCase(input);
    } catch (error) {
      reportIssue(channelIssue(error));
      return undefined;
    }
  }

  return {
    get state() { return state; },
    subscribe(listener: (snapshot: ChannelRunState) => void): () => void {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    edit(): void {
      stopRun();
      if (state.phase !== "idle") publish({ phase: "idle" });
    },
    load(source: string): ChannelCase | undefined {
      const channelCase = validate(source);
      if (channelCase) {
        stopRun();
        publish({ phase: "idle" });
      }
      return channelCase;
    },
    reportIssue,
    caseDownload(input: unknown): ChannelFile | undefined {
      const channelCase = validate(input);
      if (channelCase) return { name: `${fileStem(channelCase.name)}.json`, content: serializeChannelCase(channelCase) };
    },
    async run(input: unknown): Promise<void> {
      stopRun();
      const channelCase = validate(input);
      if (!channelCase) return;
      const run = new AbortController();
      active = run;
      publish({ phase: "running" });
      if (active !== run) return;
      try {
        const results = await solve(channelCase, run.signal);
        if (active !== run) return;
        active = undefined;
        if (Array.isArray(results)) publish({ phase: "done", channelCase, results, index: 0 });
        else reportIssue(results.issue);
      } catch (error) {
        if (active === run) reportIssue(channelIssue(error));
      }
    },
    select(index: number): void {
      if (state.phase !== "done" || !Number.isInteger(index) || !state.results[index] || index === state.index) return;
      publish({ ...state, index });
    },
    profileDownload(language: ChannelCsvLanguage): ChannelFile | undefined {
      if (state.phase !== "done") return;
      const { channelCase, results, index } = state;
      const result = results[index];
      if (!result) return;
      return {
        name: `${profileStem(channelCase, result.discharge)}.csv`,
        content: channelProfileCsv(channelCase, result, language),
      };
    },
    worksheet(settings: WorksheetSettings): WorksheetOutcome {
      const result = state.phase === "done" ? state.results[state.index] : undefined;
      if (state.phase !== "done" || state.channelCase.geometry.kind !== "prismatic" || !result) {
        return { ok: false, issue: { code: "WORKSHEET_UNAVAILABLE", path: "$" } };
      }
      const { channelCase } = state;
      const geometry = state.channelCase.geometry;
      const { bedSlope, startDepth, endDepth, steps } = settings;
      for (const [path, value] of [["startDepth", startDepth], ["endDepth", endDepth]] as const) {
        if (!Number.isFinite(value) || value <= 0 || value > geometry.wallHeight) {
          return { ok: false, issue: { code: "WORKSHEET_DEPTHS", path } };
        }
      }
      if (startDepth === endDepth) return { ok: false, issue: { code: "WORKSHEET_DEPTHS", path: "endDepth" } };
      if (!Number.isFinite(bedSlope)) return { ok: false, issue: { code: "CASE_FINITE", path: "bedSlope" } };
      if (!Number.isInteger(steps) || steps < 1 || steps >= 0xffffffff) {
        return { ok: false, issue: { code: "WORKSHEET_STEPS", path: "steps" } };
      }
      try {
        const rows = directStepWorksheet({ ...settings, geometry, discharge: result.discharge });
        return {
          ok: true, rows,
          download: { name: `${profileStem(channelCase, result.discharge)}-direct-step.csv`, content: directStepWorksheetCsv(rows) },
        };
      } catch (error) {
        return { ok: false, issue: channelIssue(error, "WORKSHEET_RUN") };
      }
    },
  };
}
