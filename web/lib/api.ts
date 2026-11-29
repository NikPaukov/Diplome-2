import { getAccessToken } from "@auth0/nextjs-auth0";
import { addToast } from "@heroui/react";
import { i18n } from "next-i18next";

import { DEV_AUTH, DEV_USER_COOKIE, readCookie } from "@/lib/auth";
import { createSseParser, type SseEvent } from "@/lib/sse";

export const BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

/** Server error body `{ code, message, details? }`; `code` is the translation key under `common:errors`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function authHeaders(): Promise<Record<string, string>> {
  if (DEV_AUTH) {
    const email = readCookie(DEV_USER_COOKIE);

    if (email) return { "X-Dev-User": email };
  } else {
    try {
      return { Authorization: `Bearer ${await getAccessToken()}` };
    } catch {
      // No session: fall through.
    }
  }
  throw new ApiError(401, "unauthenticated", "Not signed in");
}

async function send(path: string, init: RequestInit): Promise<Response> {
  let res: Response;

  try {
    res = await fetch(`${BASE_URL}/api${path}`, {
      ...init,
      headers: { ...(await authHeaders()), ...init.headers },
    });
  } catch (e) {
    if (e instanceof ApiError || (e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "network", (e as Error).message);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));

    throw new ApiError(
      res.status,
      (body.code || "unknown").toLowerCase(),
      body.message || res.statusText,
      body.details,
    );
  }

  return res;
}

export function toastError(e: unknown) {
  if ((e as Error)?.name === "AbortError") return;
  const err = e instanceof ApiError ? e : new ApiError(0, "unknown", String(e));
  const key = `common:errors.${err.code}`;
  const known = !!i18n?.exists(key);

  // Untranslated codes fall back to a generic title plus the server's message.
  addToast({
    color: "danger",
    title: i18n?.t(known ? key : "common:errors.unknown"),
    description: known ? undefined : err.message,
  });
}

type ApiOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** JSON-serialised; pass FormData for uploads. */
  body?: unknown;
  signal?: AbortSignal;
  /** Show a translated toast on failure (default true). The error is re-thrown either way. */
  toast?: boolean;
};

/** Calls `${NEXT_PUBLIC_API_URL}/api${path}` with the bearer token (or X-Dev-User) and returns parsed JSON. */
export async function api<T = unknown>(
  path: string,
  { method = "GET", body, signal, toast = true }: ApiOptions = {},
) {
  const isForm = body instanceof FormData;

  try {
    const res = await send(path, {
      method,
      signal,
      body:
        body === undefined || isForm
          ? (body as FormData | undefined)
          : JSON.stringify(body),
      headers:
        body === undefined || isForm
          ? {}
          : { "Content-Type": "application/json" },
    });

    return (res.status === 204 ? undefined : await res.json()) as T;
  } catch (e) {
    if (toast) toastError(e);
    throw e;
  }
}

/**
 * Reads a Server-Sent-Events endpoint with fetch so the Authorization header is sent.
 * Resolves when the server closes the stream; rejects with ApiError on HTTP/network errors.
 * Reconnecting (and re-syncing via the plain GET) is up to the caller.
 */
export async function streamEvents(
  path: string,
  onEvent: (event: SseEvent) => void,
  signal?: AbortSignal,
) {
  const res = await send(path, {
    signal,
    headers: { Accept: "text/event-stream" },
  });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  const push = createSseParser(onEvent);

  for (;;) {
    const { done, value } = await reader.read();

    if (done) return;
    push(value);
  }
}
