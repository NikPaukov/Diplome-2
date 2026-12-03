import type {
  ExplainMode,
  ExplanationsDto,
  ResourceDto,
} from "@stezhka/shared";

import { Button, Progress } from "@heroui/react";
import { ChevronDownIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useCallback, useEffect, useState } from "react";

import { showError } from "./offer";

import { Eyebrow } from "@/components/eyebrow";
import { useLiveJob } from "@/features/course-creation/job";
import Markdown, { READING } from "@/features/course-view/markdown";
import { api } from "@/lib/api";

const MODES: ExplainMode[] = ["simpler", "examples"];

/**
 * "Explain differently" for a lecture (FR-31, UC-11): a choice of two ways, no free text. Runs as a job, so a reload
 * finds it running or finished. Returns the controls (for the lecture card's header) and the results (shown below
 * the lecture, never replacing it); both are null until the state has loaded. Use in a component keyed by
 * `${resource.id}:${resource.version}`.
 */
export function useExplanations(
  courseId: string,
  resource: Extract<ResourceDto, { type: "lecture" }>,
) {
  const { t, i18n } = useTranslation("adaptation");
  const [state, setState] = useState<ExplanationsDto>();
  const [busy, setBusy] = useState<ExplainMode>();
  const url = `/courses/${courseId}/resources/${resource.id}/explanations`;

  const load = useCallback(
    () =>
      api<ExplanationsDto>(url, { toast: false })
        .then(setState)
        .catch(() => {
          // the control stays hidden
        }),
    [url],
  );

  useEffect(() => {
    load();
  }, [load]);

  const { live } = useLiveJob(state?.job ?? null, () => void load());
  const running = live?.status === "queued" || live?.status === "running";
  const failed =
    (live?.status === "failed" || live?.status === "stopped") &&
    !state?.items.some((x) => x.createdAt > live.createdAt);

  const ask = async (mode: ExplainMode) => {
    setBusy(mode);
    try {
      setState(
        await api<ExplanationsDto>(url, {
          method: "POST",
          body: { mode },
          toast: false,
        }),
      );
    } catch (e) {
      showError(e);
    } finally {
      setBusy(undefined);
    }
  };

  if (!state) return { controls: null, results: null };
  const titles = new Map(
    resource.content.references.map((x) => [x.n, x.title]),
  );
  const date = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, {
      dateStyle: "short",
      timeStyle: "short",
    });
  const headingId = `explain-${resource.id}`;

  const controls = (
    <div
      aria-label={t("explain.title")}
      className="flex flex-wrap items-center gap-2"
      role="group"
    >
      {MODES.map((mode) => (
        <Button
          key={mode}
          className="bg-content1"
          isDisabled={state.left === 0 || running || (!!busy && busy !== mode)}
          isLoading={busy === mode}
          variant="bordered"
          onPress={() => ask(mode)}
        >
          {t(`explain.ask.${mode}`)}
        </Button>
      ))}
      {state.left === 0 ? (
        <span className="text-small text-default-500">{t("explain.none")}</span>
      ) : (
        <span className="font-mono text-tiny text-default-500">
          <span aria-hidden>
            {t("explain.leftShort", { count: state.left })}
          </span>
          <span className="sr-only">
            {t("explain.left", { count: state.left })}
          </span>
        </span>
      )}
    </div>
  );

  const results = (running || failed || state.items.length > 0) && (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-[1.25rem]" id={headingId}>
          {t("explain.title")}
        </h2>
        <p className="text-small text-default-500">{t("explain.note")}</p>
      </div>
      {running && (
        <div
          aria-live="polite"
          className="surface flex flex-col gap-3 p-5"
          role="status"
        >
          <Progress
            isIndeterminate
            aria-label={t("explain.running")}
            classNames={{ track: "bg-track", indicator: "bg-blaze" }}
            size="sm"
          />
          <p className="text-small text-default-500">{t("explain.running")}</p>
        </div>
      )}
      {failed && !running && (
        <p
          className="rounded-medium bg-danger-50 px-4 py-3 text-small text-danger-700"
          role="alert"
        >
          {t("explain.failed")}
        </p>
      )}
      {state.items.map((x, i) => (
        <details key={x.id} className="surface group" open={i === 0}>
          <summary className="flex min-h-11 cursor-pointer select-none flex-wrap items-center gap-x-3 px-5 py-3 sm:px-8">
            <Eyebrow className="text-blaze-text">
              {t(`explain.mode.${x.mode}`)}
            </Eyebrow>
            <span className="font-mono text-tiny text-default-500">
              {date(x.createdAt)}
            </span>
            <ChevronDownIcon
              aria-hidden
              className="ml-auto shrink-0 transition-transform group-open:rotate-180"
              size={18}
            />
          </summary>
          <div className="px-5 pb-6 sm:px-8">
            <Markdown
              citations={
                titles.size
                  ? { prefix: `ref-${resource.id}`, titles }
                  : undefined
              }
              className={READING}
              text={x.markdown}
            />
          </div>
        </details>
      ))}
    </section>
  );

  return { controls, results };
}
