import { buildScenario, type BuiltScenario, type Loader } from "../scenario/build";

/** Resolve URI basenames against a user-selected collection of files. */
export function fileLoader(files: Iterable<File>): Loader {
  const byName = new Map<string, File[]>();
  for (const file of files) {
    const matches = byName.get(file.name) ?? [];
    matches.push(file);
    byName.set(file.name, matches);
  }
  return async (uri) => {
    const name = uri.split("/").at(-1) ?? "";
    const matches = byName.get(name) ?? [];
    if (!matches.length) throw new Error(`missing file: ${name}`);
    if (matches.length > 1) throw new Error(`ambiguous file: ${name}`);
    return matches[0].arrayBuffer();
  };
}

/** Load exactly one scenario JSON and its referenced local files. */
export async function loadScenarioFiles(
  files: File[], options: Parameters<typeof buildScenario>[2] = {},
): Promise<BuiltScenario> {
  const scenarios = files.filter((file) => file.name.endsWith(".json"));
  if (scenarios.length !== 1)
    throw new Error(`expected one scenario JSON file, got ${scenarios.length}`);
  const text = await scenarios[0].text();
  let json: unknown;
  try { json = JSON.parse(text); }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error(`scenario JSON: ${error.message}`);
    throw error;
  }
  return buildScenario(json, fileLoader(files.filter((file) => file !== scenarios[0])), options);
}
