import type { JobDto } from "@stezhka/shared";

import { addToast, Button, Progress } from "@heroui/react";
import { i18n, useTranslation } from "next-i18next";
import { useEffect, useState } from "react";

import { api, ApiError, streamEvents, toastError } from "@/lib/api";

/** Toast for a failed action: this feature's error codes first, then the common ones. */
export function showError(e: unknown) {
  const key = `courseCreation:errors.${e instanceof ApiError ? e.code : ""}`;

  if (e instanceof ApiError && i18n?.exists(key))
    addToast({ color: "danger", title: i18n.t(key) });
  else toastError(e);
}

const isTerminal = (job: JobDto) =>
  job.status === "done" || job.status === "failed" || job.status === "stopped";

const RESYNC_MS = 2000;

/**
 * Follows a job live over SSE. After a disconnect it re-syncs with the plain GET and reconnects;
 * once the job is finished `onSettled` runs (the wizard re-fetches its state).
 */
export function useLiveJob(job: JobDto | null, onSettled: () => void) {
  const [live, setLive] = useState(job);
  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => setLive(job), [job]);

  useEffect(() => {
    if (!job || isTerminal(job)) return;
    const abort = new AbortController();
    const seen: { last: JobDto | null } = { last: null };

    (async () => {
      while (!abort.signal.aborted) {
        try {
          await streamEvents(
            `/jobs/${job.id}/events`,
            (event) => {
              seen.last = JSON.parse(event.data);
              setLive(seen.last);
              setReconnecting(false);
            },
            abort.signal,
          );
        } catch {
          // Network drop or server restart: re-sync below.
        }
        if (abort.signal.aborted) return;
        if (seen.last && isTerminal(seen.last)) return onSettled();
        setReconnecting(true);
        await new Promise((resolve) => setTimeout(resolve, RESYNC_MS));
        try {
          seen.last = await api<JobDto>(`/jobs/${job.id}`, { toast: false });
          setLive(seen.last);
          if (isTerminal(seen.last)) return onSettled();
        } catch {
          // Still offline: keep trying.
        }
      }
    })();

    return () => abort.abort();
  }, [job?.id, job?.status]);

  return { live, reconnecting };
}

/** Progress of a running job, or its failure with a retry button. */
export function JobStatus({
  job,
  reconnecting,
  onRetried,
}: {
  job: JobDto;
  reconnecting?: boolean;
  onRetried: () => void;
}) {
  const { t } = useTranslation("courseCreation");
  const [retrying, setRetrying] = useState(false);
  const [now, setNow] = useState(Date.now());
  const running = job.status === "running" || job.status === "queued";

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(timer);
  }, [running]);

  const retry = async () => {
    setRetrying(true);
    try {
      await api(`/jobs/${job.id}/retry`, { method: "POST", toast: false });
      onRetried();
    } catch (e) {
      showError(e);
    } finally {
      setRetrying(false);
    }
  };

  if (running) {
    const step = job.steps.at(-1)?.name ?? job.progress?.label;
    const seconds = Math.max(
      0,
      Math.round((now - Date.parse(job.createdAt)) / 1000),
    );

    return (
      <div
        aria-live="polite"
        className="surface flex flex-col gap-3 p-5"
        role="status"
      >
        <Progress
          isIndeterminate
          aria-label={step ? t(`job.steps.${step}`) : t("job.running")}
          classNames={{ track: "bg-track" }}
          size="sm"
        />
        <p className="flex justify-between gap-2 text-small text-default-500">
          <span>
            {job.status === "queued"
              ? t("job.queued")
              : step
                ? t(`job.steps.${step}`)
                : t("job.running")}
          </span>
          <span className="font-mono">{t("job.elapsed", { s: seconds })}</span>
        </p>
        {reconnecting && (
          <p className="text-small text-blaze-text">{t("job.reconnecting")}</p>
        )}
      </div>
    );
  }

  if (job.status === "failed" || job.status === "stopped")
    return (
      <div
        className="flex flex-col gap-3 rounded-large bg-danger-50 p-4 text-danger-700 sm:flex-row sm:items-center sm:justify-between"
        role="alert"
      >
        <p>{t(job.status === "failed" ? "job.failed" : "job.stopped")}</p>
        {job.status === "failed" && (
          <Button
            className="shrink-0 border-danger-600 bg-content1 text-danger-600"
            isLoading={retrying}
            variant="bordered"
            onPress={retry}
          >
            {t("job.retry")}
          </Button>
        )}
      </div>
    );

  return null;
}
