import type { CourseDto, CreationDto, JobDto } from "@stezhka/shared";

import { Button, Progress, Spinner } from "@heroui/react";
import { AlertTriangleIcon, CheckCircle2Icon, CircleIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useCallback, useEffect, useState } from "react";

import { showError } from "./errors";

import { useLiveJob } from "@/features/course-creation/job";
import { api } from "@/lib/api";

// Step names of the content job (server modules/generation/content.ts): `<moduleId>:lecture:<n>`,
// `<moduleId>:quiz`, `<moduleId>:code`, `<moduleId>:coverage` — the last one done means the module is complete.
const stageOf = (step: string) => step.split(":")[1] as string;

function moduleState(job: JobDto, moduleId: string) {
  const own = job.steps.filter((s) => s.name.startsWith(`${moduleId}:`));

  if (own.some((s) => s.name === `${moduleId}:coverage` && s.status === "done"))
    return { state: "done" as const };
  if (!own.length) return { state: "pending" as const };
  const current = own.find((s) => s.status === "running") ?? own.at(-1)!;

  return { state: "active" as const, stage: stageOf(current.name) };
}

/**
 * Live progress of the course content job (FR-19) on the course page: stages per module, then the stopped or
 * failed state. `onSettled` runs when the job finishes, so the page reloads the course.
 */
export function GenerationPanel({
  course,
  onSettled,
}: {
  course: CourseDto;
  onSettled: () => void;
}) {
  const { t } = useTranslation("generation");
  const [job, setJob] = useState<JobDto | null>();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(
    () =>
      api<CreationDto>(`/courses/${course.id}/creation`, { toast: false })
        .then((s) => setJob(s.job))
        .catch(showError),
    [course.id],
  );

  useEffect(() => {
    load();
  }, [load]);

  const { live, reconnecting } = useLiveJob(job ?? null, () => {
    load();
    onSettled();
  });
  const running = live?.status === "queued" || live?.status === "running";

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(timer);
  }, [running]);

  // Start (a generation interrupted before its job existed) or retry a failed one from its failed unit.
  const start = async () => {
    setBusy(true);
    try {
      const next = await api<CreationDto>(`/courses/${course.id}/generate`, {
        method: "POST",
        toast: false,
      });

      setJob(next.job);
      onSettled();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };

  if (job === undefined)
    return (
      <div className="flex justify-center py-8">
        <Spinner />
      </div>
    );

  const modules = course.modules.filter((m) => m.kind === "main");
  const done = live?.progress?.done ?? 0;
  const seconds = live
    ? Math.max(0, Math.round((now - Date.parse(live.createdAt)) / 1000))
    : 0;
  const studyable = course.modules.some((m) => m.status !== "locked");

  return (
    <section
      aria-labelledby="generation-title"
      className="flex flex-col gap-4 rounded-large bg-content2 p-4"
    >
      <h2 className="text-xl font-semibold" id="generation-title">
        {t("title")}
      </h2>

      {!live && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-default-600">{t("notStarted")}</p>
          <Button color="primary" isLoading={busy} onPress={start}>
            {t("start")}
          </Button>
        </div>
      )}

      {running && (
        <div aria-live="polite" className="flex flex-col gap-2" role="status">
          <p className="text-default-600">{t("intro")}</p>
          <Progress
            aria-label={t("title")}
            size="sm"
            value={modules.length ? (done / modules.length) * 100 : 0}
          />
          <p className="flex justify-between gap-2 text-small text-default-600">
            <span>
              {live.status === "queued"
                ? t("queued")
                : t("modulesDone", { done, total: modules.length })}
            </span>
            <span>
              {t("elapsed", {
                m: Math.floor(seconds / 60),
                s: seconds % 60,
              })}
            </span>
          </p>
          {reconnecting && (
            <p className="text-small text-warning-600">{t("reconnecting")}</p>
          )}
        </div>
      )}

      {live?.status === "stopped" && (
        <div
          className="rounded-medium bg-warning-50 p-3 text-warning-800"
          role="alert"
        >
          {t("stopped")} {studyable && t("studyMeanwhile")}
        </div>
      )}

      {live?.status === "failed" && (
        <div
          className="flex flex-col gap-3 rounded-medium bg-danger-50 p-3 text-danger-700 sm:flex-row sm:items-center sm:justify-between"
          role="alert"
        >
          <p>
            {t("failed")} {studyable && t("studyMeanwhile")}
          </p>
          <Button
            className="shrink-0"
            color="danger"
            isLoading={busy}
            variant="flat"
            onPress={start}
          >
            {t("retry")}
          </Button>
        </div>
      )}

      {live && (
        <ol className="flex flex-col gap-2">
          {modules.map((m, i) => {
            const { state, stage } = moduleState(live, m.id);
            const halted = state === "active" && !running;

            return (
              <li key={m.id} className="flex items-start gap-2">
                {state === "done" ? (
                  <CheckCircle2Icon
                    aria-hidden
                    className="mt-0.5 shrink-0 text-success"
                    size={18}
                  />
                ) : halted ? (
                  <AlertTriangleIcon
                    aria-hidden
                    className="mt-0.5 shrink-0 text-warning"
                    size={18}
                  />
                ) : state === "active" ? (
                  <Spinner className="shrink-0" size="sm" />
                ) : (
                  <CircleIcon
                    aria-hidden
                    className="mt-0.5 shrink-0 text-default-300"
                    size={18}
                  />
                )}
                <span className="min-w-0">
                  <span
                    className={state === "pending" ? "text-default-500" : ""}
                  >
                    {i + 1}. {m.title}
                  </span>
                  <span className="block text-small text-default-500">
                    {state === "active"
                      ? t(`stages.${stage}`)
                      : t(`moduleState.${state}`)}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
