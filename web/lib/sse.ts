// Server-Sent Events parser for fetch streams (EventSource cannot send an Authorization header).
// Kept free of imports and TS-only syntax so `node lib/sse.check.mjs` can load it directly.
export type SseEvent = { event: string; data: string; id?: string };

export function createSseParser(onEvent: (event: SseEvent) => void) {
  let buffer = "";

  return (chunk: string) => {
    // A trailing "\r" may be half of a "\r\n" split across chunks, so it waits for the next one.
    buffer = (buffer + chunk).replace(/\r\n|\r(?!$)/g, "\n");
    let end;

    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      const event: SseEvent = { event: "message", data: "" };
      const data: string[] = [];

      buffer = buffer.slice(end + 2);
      for (const line of block.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");

        if (field === "data") data.push(value);
        else if (field === "event") event.event = value;
        else if (field === "id") event.id = value;
      }
      if (data.length) onEvent({ ...event, data: data.join("\n") });
    }
  };
}
