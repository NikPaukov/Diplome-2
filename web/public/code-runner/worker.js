// Executes learner code for web/features/code-runner/runner.ts. Plain JS, served as is (no bundling).
// The page starts it from a data: URL, so it runs in an opaque origin: it gets none of the app's
// cookies, storage or credentialed same-origin requests. lockdown() additionally removes the network,
// storage and messaging APIs before any learner code runs.
"use strict";

const post = self.postMessage.bind(self);
const OUTPUT_CAP = 10000; // memory guard only; the page truncates further

const PY_HARNESS = `
import io, json, linecache, sys, traceback

class _Out(io.StringIO):
    def write(self, s):
        if self.tell() <= ${OUTPUT_CAP}:
            super().write(s)
        return len(s)

def _fmt(e):
    tb = [f for f in traceback.extract_tb(e.__traceback__) if f.filename == "<solution>"]
    return "".join(traceback.format_list(tb) + traceback.format_exception_only(type(e), e)).rstrip()

_fn = None

def _load(code, name):
    global _fn
    sys.stdout = sys.stderr = _Out()
    linecache.cache["<solution>"] = (len(code), None, code.splitlines(True), "<solution>")
    try:
        ns = {"__name__": "__main__"}
        exec(compile(code, "<solution>", "exec"), ns)
        _fn = ns.get(name)
        if not callable(_fn):
            raise NameError(f"name '{name}' is not defined")
    except BaseException as e:
        return _fmt(e)

def _call(args):
    sys.stdout = sys.stderr = out = _Out()
    r = {}
    try:
        v = _fn(*json.loads(args))
        try:
            r["json"] = json.dumps(v, allow_nan=False)
        except (TypeError, ValueError):
            r["repr"] = repr(v)
    except BaseException as e:
        r["error"] = _fmt(e)
    r["output"] = out.getvalue()
    return json.dumps(r)
`;

let pyLoad, pyCall;

function lockdown() {
  const names = [
    "fetch", "XMLHttpRequest", "WebSocket", "WebSocketStream", "WebTransport", "EventSource",
    "importScripts", "indexedDB", "caches", "BroadcastChannel", "Worker", "SharedWorker", "postMessage",
  ];

  for (const name of names) {
    for (let o = self; o; o = Object.getPrototypeOf(o)) {
      if (!Object.prototype.hasOwnProperty.call(o, name)) continue;
      try {
        Object.defineProperty(o, name, { value: undefined, writable: false, configurable: false });
      } catch {
        // Not configurable in this browser; reported by the browser check, nothing else to do.
      }
    }
  }
}

// JSON-representable without loss (what the comparison on the page understands).
function isJson(v) {
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return Array.from(v).every(isJson);
  if (typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);

  return (proto === Object.prototype || proto === null) && Object.values(v).every(isJson);
}

// Readable form of any value: console output and non-JSON return values.
function show(v) {
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "bigint") return v + "n";
  if (typeof v === "function") return "[Function " + (v.name || "anonymous") + "]";
  if (Array.isArray(v)) return "[" + Array.from(v, show).join(", ") + "]";
  if (v instanceof Map) return "Map(" + show([...v]) + ")";
  if (v instanceof Set) return "Set(" + show([...v]) + ")";
  if (v && typeof v === "object")
    return "{" + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ": " + show(x)).join(", ") + "}";

  return String(v);
}

const errorText = (e) => (e instanceof Error ? String(e) : "Uncaught " + show(e));

async function runJs({ code, entrypoint, args }) {
  let out = "";
  const log = (...xs) => {
    if (out.length <= OUTPUT_CAP) out += xs.map((x) => (typeof x === "string" ? x : show(x))).join(" ") + "\n";
  };

  for (const k of ["log", "info", "warn", "error", "debug"]) console[k] = log;
  lockdown();

  let fn;

  try {
    fn = new Function(code + "\nreturn " + entrypoint + ";")();
    if (typeof fn !== "function") throw new TypeError(entrypoint + " is not a function");
  } catch (e) {
    return post({ type: "load-error", error: errorText(e) });
  }

  for (const a of args) {
    out = "";
    const r = {};
    const t0 = performance.now();

    try {
      const v = await fn(...a);

      if (isJson(v)) r.json = JSON.stringify(v);
      else r.repr = show(v);
    } catch (e) {
      r.error = errorText(e);
    }
    post({ type: "test", ...r, output: out, ms: performance.now() - t0 });
  }
  post({ type: "done" });
}

function runPython({ code, entrypoint, args }) {
  const error = pyLoad(code, entrypoint);

  if (error != null) return post({ type: "load-error", error });
  for (const a of args) {
    const t0 = performance.now();
    const r = JSON.parse(pyCall(JSON.stringify(a)));

    post({ type: "test", ...r, ms: performance.now() - t0 });
  }
  post({ type: "done" });
}

self.addEventListener("message", async ({ data }) => {
  try {
    if (data.type === "init") {
      importScripts(data.indexURL + "pyodide.js");
      const pyodide = await self.loadPyodide({ indexURL: data.indexURL });

      pyodide.runPython(PY_HARNESS);
      pyLoad = pyodide.globals.get("_load");
      pyCall = pyodide.globals.get("_call");
      lockdown();
      post({ type: "ready" });
    } else if (data.language === "python") runPython(data);
    else await runJs(data);
  } catch (e) {
    post({ type: "fatal", error: String(e) });
  }
});
