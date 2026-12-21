export function workerTask<Input, Result>(worker: Worker, input: Input, signal: AbortSignal,
  transfer: Transferable[] = []): Promise<Result> {
  return new Promise((resolve, reject) => {
    function finish() {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    }
    function abort() {
      finish();
      reject(signal.reason);
    }
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<Result>) => { finish(); resolve(data); };
    worker.onerror = () => { finish(); reject(new Error("Hydrology worker failed")); };
    worker.onmessageerror = () => { finish(); reject(new Error("Invalid hydrology worker response")); };
    try {
      worker.postMessage(input, transfer);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}
