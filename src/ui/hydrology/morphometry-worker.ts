import { geometryTask, toolIssue, type GeometryWorkerInput } from "../../results/hydro-tools";

self.onmessage = async ({ data }: MessageEvent<GeometryWorkerInput>) => {
  const { task, dem } = data;
  try {
    postMessage(await geometryTask(task, dem));
  } catch (error) {
    postMessage(toolIssue(error, task.kind === "measure" && task.elevation ? "DEM_UNAVAILABLE" : "GEOMETRY_FILE"));
  }
};
