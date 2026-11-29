import type { CodeLanguage, CodeTest } from "@stezhka/shared";

export type RunInput = {
  language: CodeLanguage;
  code: string;
  entrypoint: string;
  tests: CodeTest[];
  timeoutMs?: number;
};

/** For hidden tests only `name`, `hidden`, `passed` and `durationMs` are kept. */
export type TestResult = {
  name: string;
  hidden: boolean;
  passed: boolean;
  /** JSON text of the return value, or its readable form when it is not JSON (`undefined`, a set, NaN…). */
  actual?: string;
  /** The exception the call raised. */
  error?: string;
  output?: string;
  durationMs: number;
};

export type RunResult = {
  /** Results in test order; shorter than `total` when the run was killed (the rest did not run). */
  tests: TestResult[];
  passed: number;
  total: number;
  timedOut: boolean;
  /** The code did not load: syntax error, exception at top level or no `entrypoint` function. */
  loadError?: string;
};

/** What the worker (public/code-runner/worker.js) posts per test. */
export type WorkerTest = {
  json?: string | null;
  repr?: string | null;
  error?: string | null;
  output?: string | null;
  ms: number;
};

export const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/";
export const MAX_TEXT = 2000;

export const truncate = (s: string, max = MAX_TEXT) =>
  s.length > max ? s.slice(0, max) + "…" : s;

/**
 * Equality of two JSON values. Safe integers compare exactly; any other pair of numbers may differ by
 * up to 1e-9 relative (absolute below 1), because expected values are written as
 * decimal literals (0.3) while a correct float computation gives 0.30000000000000004.
 * Types never coerce (true ≠ 1, "1" ≠ 1, null ≠ 0); arrays compare by order; objects by key set,
 * ignoring key order. Python results arrive through json.dumps, so tuples equal lists, dict keys
 * become strings and 3.0 equals 3.
 */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number")
    return Number.isSafeInteger(a) && Number.isSafeInteger(b)
      ? a === b
      : Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => jsonEqual(x, b[i]))
    );
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const rb = b as Record<string, unknown>;

    return (
      ka.length === Object.keys(b).length &&
      ka.every(
        (k) =>
          Object.prototype.hasOwnProperty.call(b, k) &&
          jsonEqual((a as Record<string, unknown>)[k], rb[k]),
      )
    );
  }

  return a === b;
}

export function toTestResult(test: CodeTest, r: WorkerTest): TestResult {
  const passed = r.json != null && jsonEqual(JSON.parse(r.json), test.expected);
  const base = {
    name: test.name,
    hidden: test.hidden,
    passed,
    durationMs: Math.round(r.ms),
  };

  if (test.hidden) return base;

  return {
    ...base,
    actual: r.error == null ? truncate(r.json ?? r.repr ?? "") : undefined,
    error: r.error == null ? undefined : truncate(r.error),
    output: truncate(r.output ?? ""),
  };
}

export const summarize = (
  total: number,
  tests: TestResult[],
  extra: Partial<RunResult> = {},
): RunResult => ({
  tests,
  passed: tests.filter((t) => t.passed).length,
  total,
  timedOut: false,
  ...extra,
});

// A data: URL worker has an opaque origin (no app cookies or storage); it pulls the real script in.
function spawn() {
  const url = new URL("/code-runner/worker.js", location.href).href;

  return new Worker(
    "data:text/javascript," +
      encodeURIComponent(`importScripts(${JSON.stringify(url)})`),
  );
}

let python: Promise<Worker> | undefined;

/** Starts (once) the Python worker and resolves when Pyodide is ready; rejects when it cannot load. */
export function loadPython(): Promise<Worker> {
  python ??= new Promise<Worker>((resolve, reject) => {
    const w = spawn();
    const fail = (error: string) => {
      w.terminate();
      python = undefined;
      reject(new Error(error));
    };

    w.onmessage = ({ data }) =>
      data.type === "ready" ? resolve(w) : fail(String(data.error));
    w.onerror = (e) => fail(e.message || "Python worker failed");
    w.postMessage({ type: "init", indexURL: PYODIDE_URL });
  });

  return python;
}

/**
 * Calls `entrypoint(...test.args)` in a worker for every test and compares with `test.expected`.
 * The whole run is killed after `timeoutMs` (Python: counted after the runtime has loaded).
 * One run at a time: the Python worker is shared. Rejects only when Pyodide cannot be loaded.
 */
export async function runTests({
  language,
  code,
  entrypoint,
  tests,
  timeoutMs = 10000,
}: RunInput): Promise<RunResult> {
  const worker = language === "python" ? await loadPython() : spawn();

  return new Promise((resolve) => {
    const results: TestResult[] = [];
    const finish = (extra: Partial<RunResult>, kill: boolean) => {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = null;
      if (kill || language === "javascript") worker.terminate();
      if (kill && language === "python") python = undefined;
      resolve(summarize(tests.length, results, extra));
    };
    const timer = setTimeout(() => finish({ timedOut: true }, true), timeoutMs);

    worker.onmessage = ({ data }) => {
      if (data.type === "test")
        results.push(toTestResult(tests[results.length], data));
      else if (data.type === "done") finish({}, false);
      else
        finish(
          { loadError: truncate(String(data.error)) },
          data.type === "fatal",
        );
    };
    worker.onerror = (e) => {
      e.preventDefault();
      finish({ loadError: e.message || "Worker failed" }, true);
    };
    worker.postMessage({
      type: "run",
      language,
      code,
      entrypoint,
      args: tests.map((t) => t.args),
    });
  });
}
