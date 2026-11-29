import type {
  ExplainMode,
  ExplanationsDto,
  ResourceDto,
} from "@stezhka/shared";

import { Button, Progress } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { useCallback, useEffect, useState } from "react";

import { showError } from "./offer";

import { useLiveJob } from "@/features/course-creation/job";
import Markdown from "@/features/course-view/markdown";
import { api } from "@/lib/api";

const MODES: ExplainMode[] = ["simpler", "examples"];

/**
 * "Explain differently" under a lecture (FR-31, UC-11): a choice of two ways, no free text. Runs as a job, so a reload
 * finds it running or finished; the explanations are shown below the lecture and never replace it.
 * Mount with `key={`${resource.id}:${resource.version}`}`.
 */
export function ExplainDifferently({
  courseId,
  resource,
}: {
  courseId: string;
  resource: Extract<ResourceDto, { type: "lecture" }>;
}) {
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

  if (!state) return null;
  const titles = new Map(
    resource.content.references.map((x) => [x.n, x.title]),
  );
  const date = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, {
      dateStyle: "short",
      timeStyle: "short",
    });

  return (
    <section
      aria-labelledby={`explain-${resource.id}`}
      className="flex flex-col gap-3 rounded-large bg-content2 p-4"
    >
      <h3 className="font-semibold" id={`explain-${resource.id}`}>
        {t("explain.title")}
      </h3>
      {running ? (
        <div aria-live="polite" className="flex flex-col gap-2" role="status">
          <Progress
            isIndeterminate
            aria-label={t("explain.running")}
            size="sm"
          />
          <p className="text-small text-default-600">{t("explain.running")}</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {MODES.map((mode) => (
            <Button
              key={mode}
              isDisabled={state.left === 0 || (!!busy && busy !== mode)}
              isLoading={busy === mode}
              size="sm"
              variant="flat"
              onPress={() => ask(mode)}
            >
              {t(`explain.mode.${mode}`)}
            </Button>
          ))}
          <span className="text-small text-default-500">
            {state.left === 0
              ? t("explain.none")
              : t("explain.left", { count: state.left })}
          </span>
        </div>
      )}
      {failed && !running && (
        <p className="text-small text-danger-600" role="alert">
          {t("explain.failed")}
        </p>
      )}
      {state.items.map((x, i) => (
        <details
          key={x.id}
          className="rounded-medium bg-content1 p-3"
          open={i === 0}
        >
          <summary className="cursor-pointer select-none text-small font-medium">
            {t(`explain.mode.${x.mode}`)} · {date(x.createdAt)}
          </summary>
          <div className="mt-2">
            <Markdown
              citations={
                titles.size
                  ? { prefix: `ref-${resource.id}`, titles }
                  : undefined
              }
              text={x.markdown}
            />
          </div>
        </details>
      ))}
    </section>
  );
}
