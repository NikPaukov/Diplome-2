// Run: node lib/sse.check.mjs (Node >= 23 strips the types of sse.ts).
import assert from "node:assert/strict";

import { createSseParser } from "./sse.ts";

const events = [];
const push = createSseParser((e) => events.push(e));

push(': keep-alive\n\nevent: progress\nid: 7\ndata: {"step":"lecture",');
push('"done":2}\n\ndata: line1\r');
push("\ndata: line2\r\n\r\nevent: done\n");
push("data: \n\n");

assert.deepEqual(events, [
  { event: "progress", id: "7", data: '{"step":"lecture","done":2}' },
  { event: "message", data: "line1\nline2" },
  { event: "done", data: "" },
]);
console.log("sse parser ok");
