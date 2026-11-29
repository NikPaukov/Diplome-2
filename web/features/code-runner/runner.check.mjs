// Run: node features/code-runner/runner.check.mjs (Node >= 23 strips the types of runner.ts).
import assert from "node:assert/strict";

import { jsonEqual, MAX_TEXT, summarize, toTestResult, truncate } from "./runner.ts";

// Numbers: integers exact, fractions within 1e-9 relative.
assert.ok(jsonEqual(0.1 + 0.2, 0.3));
assert.ok(jsonEqual(1e20 * 1.1, 1.1e20));
assert.ok(jsonEqual(3, 3));
assert.ok(!jsonEqual(1e15, 1e15 + 1));
assert.ok(!jsonEqual(0.3, 0.31));
assert.ok(!jsonEqual(1, 1.0001));

// No coercion between JSON types.
assert.ok(!jsonEqual(true, 1));
assert.ok(!jsonEqual("1", 1));
assert.ok(!jsonEqual(null, 0));
assert.ok(!jsonEqual(null, {}));
assert.ok(!jsonEqual([], {}));
assert.ok(jsonEqual(null, null));
assert.ok(jsonEqual("ab", "ab"));

// Arrays by order, objects by key set.
assert.ok(jsonEqual([1, [2, { a: [0.1 + 0.2] }]], [1, [2, { a: [0.3] }]]));
assert.ok(!jsonEqual([1, 2], [2, 1]));
assert.ok(!jsonEqual([1], [1, 1]));
assert.ok(jsonEqual({ a: 1, b: { c: null } }, { b: { c: null }, a: 1 }));
assert.ok(!jsonEqual({ a: 1 }, { a: 1, b: 2 }));
assert.ok(!jsonEqual({ a: undefined }, { b: undefined }));
assert.ok(!jsonEqual({ toString: 1 }, {}));

// Shaping: Python tuple (json.dumps → list) passes; non-JSON value shown as repr and fails.
const pub = { name: "t", args: [], expected: [1, 2], hidden: false };

assert.deepEqual(toTestResult(pub, { json: "[1, 2]", output: "hi\n", ms: 1.6 }), {
  name: "t",
  hidden: false,
  passed: true,
  durationMs: 2,
  actual: "[1, 2]",
  error: undefined,
  output: "hi\n",
});
assert.deepEqual(toTestResult(pub, { json: null, repr: "{1, 2}", error: null, output: "", ms: 0 }), {
  name: "t",
  hidden: false,
  passed: false,
  durationMs: 0,
  actual: "{1, 2}",
  error: undefined,
  output: "",
});
const thrown = toTestResult(pub, { error: "ZeroDivisionError: division by zero", ms: 0 });

assert.equal(thrown.passed, false);
assert.equal(thrown.actual, undefined);
assert.equal(thrown.error, "ZeroDivisionError: division by zero");

// Hidden tests keep no details.
assert.deepEqual(
  toTestResult({ ...pub, hidden: true }, { json: "[1,2]", output: "secret", ms: 3 }),
  { name: "t", hidden: true, passed: true, durationMs: 3 },
);

// Truncation of huge values and output.
const huge = toTestResult(pub, { json: JSON.stringify(Array(5000).fill(7)), output: "x".repeat(9000), ms: 0 });

assert.equal(huge.actual.length, MAX_TEXT + 1);
assert.ok(huge.actual.endsWith("…"));
assert.equal(huge.output.length, MAX_TEXT + 1);
assert.equal(truncate("short"), "short");

// Summary counts passed tests against the full total (tests cut by a timeout count as failed).
assert.deepEqual(summarize(4, [{ passed: true }, { passed: false }], { timedOut: true }), {
  tests: [{ passed: true }, { passed: false }],
  passed: 1,
  total: 4,
  timedOut: true,
});
console.log("code runner ok");
