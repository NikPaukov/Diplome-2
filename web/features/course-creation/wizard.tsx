import type { CourseStatus, CreationDto } from "@stezhka/shared";

import {
  Accordion,
  AccordionItem,
  addToast,
  Button,
  Chip,
  Spinner,
} from "@heroui/react";
import { DRAFT_ONLY_FIELDS } from "@stezhka/shared";
import { useTranslation } from "next-i18next";
import NextLink from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useState } from "react";

import { DiagnosticStep } from "./diagnostic-step";
import { JobStatus, showError, useLiveJob } from "./job";
import { QuestionnaireForm } from "./questionnaire-form";
import { isCreationStatus, STAGES } from "./stages";
import {
  type Act,
  ApprovedStep,
  MasteryPanel,
  SyllabusStep,
} from "./syllabus-step";

import { Eyebrow } from "@/components/eyebrow";
import { Trail } from "@/components/trail";
import { SourcesStep } from "@/features/sources/SourcesStep";
import { api, ApiError } from "@/lib/api";

/** The creation stages as a trail; below `sm` the current stage is spelled out above the markers. */
export function StageTrail({ status }: { status: CourseStatus }) {
  const { t } = useTranslation("courseCreation");
  const current = STAGES.indexOf(status as (typeof STAGES)[number]);

  return (
    <nav aria-label={t("wizardTitle")} className="flex flex-col gap-2">
      <p className="text-small text-default-500 sm:hidden">
        {t("stageOf", { n: current + 1, total: STAGES.length })}:{" "}
        <span className="font-semibold text-foreground">
          {t(`stages.${status}`)}
        </span>
      </p>
      <Trail
        label={t("stagesLabel")}
        steps={STAGES.map((stage, i) => ({
          key: stage,
          label: t(`stages.${stage}`),
          state: i < current ? "done" : i === current ? "current" : "ahead",
        }))}
      />
    </nav>
  );
}

/** One page for the whole creation flow: renders the step of the current course status, so a reload resumes it. */
export function CreationWizard({ courseId }: { courseId: string }) {
  const { t } = useTranslation(["courseCreation", "common"]);
  const [state, setState] = useState<CreationDto | "error" | null>(null);
  const router = useRouter();

  const load = useCallback(() => {
    api<CreationDto>(`/courses/${courseId}/creation`, { toast: false })
      .then(setState)
      .catch((e) => {
        showError(e);
        setState((s) => (s && s !== "error" ? s : "error"));
      });
  }, [courseId]);

  useEffect(load, [load]);

  // Once generation starts the course page takes over: it shows the progress, then the course.
  const left =
    state && state !== "error" && !isCreationStatus(state.course.status);

  useEffect(() => {
    if (left) router.replace(`/courses/${courseId}`);
  }, [left]);

  const { live: job, reconnecting } = useLiveJob(
    state && state !== "error" ? state.job : null,
    load,
  );

  const act: Act = async (path, body, method = "POST") => {
    try {
      const next = await api<CreationDto>(path, { method, body, toast: false });

      if (next?.course) setState(next);

      return true;
    } catch (e) {
      showError(e);
      if (e instanceof ApiError && e.code === "wrong_course_status") load();

      return false;
    }
  };

  if (state === null)
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" />
      </div>
    );

  if (state === "error")
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <p className="text-default-500">{t("load.failed")}</p>
        <Button variant="bordered" onPress={load}>
          {t("load.retry")}
        </Button>
      </div>
    );

  const { course } = state;

  if (!isCreationStatus(course.status))
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <p className="text-default-500">{t("done.text")}</p>
        <Button
          as={NextLink}
          className="font-semibold"
          color="primary"
          href={`/courses/${course.id}`}
        >
          {t("done.open")}
        </Button>
      </div>
    );

  const draftJobFailed = course.status === "draft" && job?.status === "failed";
  const canEditQuestionnaire = course.status !== "approved";

  const saveQuestionnaire = async (values: CreationDto["questionnaire"]) => {
    const { goal, hoursPerWeek, weeks, targetMastery } = values;
    const ok = await act(
      `/courses/${course.id}/questionnaire`,
      course.status === "draft"
        ? values
        : { goal, hoursPerWeek, weeks, targetMastery },
      "PATCH",
    );

    if (ok)
      addToast({
        color: "success",
        title: t("form.saved"),
        description:
          course.status === "syllabus" ? t("form.applyHint") : undefined,
      });
  };

  const showQuestionnaire =
    canEditQuestionnaire && (course.status !== "draft" || draftJobFailed);
  const q = state.questionnaire;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-1.5">
        <Eyebrow>{t("newTitle")}</Eyebrow>
        <h1 className="break-words text-[1.375rem] leading-tight">
          {course.title}
        </h1>
      </div>
      <StageTrail status={course.status} />

      <div className="flex flex-wrap items-start gap-8">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-8">
          {course.status === "draft" && (
            <section className="flex flex-col gap-4">
              <h2 className="text-[1.75rem] leading-tight tracking-[-0.02em] sm:text-[2.125rem]">
                {t("job.steps.topics")}
              </h2>
              {job && (
                <JobStatus
                  job={job}
                  reconnecting={reconnecting}
                  onRetried={load}
                />
              )}
              {!job && (
                // No job at all (the server stopped between saving the course and queueing it): start one.
                <div className="surface flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-default-500">
                    {t("generation:topicsNotStarted")}
                  </p>
                  <Button
                    className="font-semibold"
                    color="primary"
                    onPress={() => act(`/courses/${course.id}/topics`)}
                  >
                    {t("generation:startTopics")}
                  </Button>
                </div>
              )}
              {draftJobFailed && (
                <p className="text-small text-default-500">
                  {t("topics.fixQuestionnaire")}
                </p>
              )}
            </section>
          )}

          {course.status !== "draft" && course.status !== "syllabus" && (
            <section className="flex flex-col gap-3">
              <h2 className="text-base">{t("topics.title")}</h2>
              <ul className="flex flex-wrap gap-2">
                {course.topics.map((topic) => (
                  <li key={topic.id}>
                    <Chip variant="flat">{topic.title}</Chip>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {course.status === "sources" && (
            <section className="flex flex-col gap-3">
              <SourcesStep courseId={course.id} onDone={load} />
              <p className="text-small text-default-500 sm:text-right">
                {t("sources.waiting")}
              </p>
            </section>
          )}

          {course.status === "diagnostic" && (
            <DiagnosticStep
              act={act}
              job={job}
              reconnecting={reconnecting}
              reload={load}
              state={state}
            />
          )}

          {course.status === "syllabus" && (
            <SyllabusStep
              act={act}
              job={job}
              reconnecting={reconnecting}
              reload={load}
              state={state}
            />
          )}

          {course.status === "approved" && (
            <ApprovedStep act={act} state={state} />
          )}
        </div>

        {(showQuestionnaire ||
          (course.status === "syllabus" && state.mastery.length > 0)) && (
          <aside className="flex min-w-0 flex-[1_1_280px] flex-col gap-4 lg:max-w-[340px]">
            {course.status === "syllabus" && <MasteryPanel state={state} />}
            {showQuestionnaire && (
              <section className="surface flex flex-col gap-3 p-5">
                <h2 className="text-base">{t("questionnaire")}</h2>
                <dl className="flex flex-col gap-2 text-[0.9375rem]">
                  {(
                    [
                      ["summary.level", t(`form.levels.${q.level}`)],
                      [
                        "summary.time",
                        t("summary.timeValue", {
                          h: q.hoursPerWeek,
                          w: q.weeks,
                        }),
                      ],
                      [
                        "summary.target",
                        t("common:percent", {
                          n: Math.round(q.targetMastery * 100),
                        }),
                      ],
                    ] as const
                  ).map(([key, value]) => (
                    <div key={key} className="flex justify-between gap-3">
                      <dt className="text-default-500">{t(key)}</dt>
                      <dd className="text-right">{value}</dd>
                    </div>
                  ))}
                </dl>
                <Accordion
                  className="px-0"
                  defaultExpandedKeys={draftJobFailed ? ["q"] : []}
                  itemClasses={{
                    trigger: "py-2",
                    title: "text-[0.9375rem] font-medium text-primary",
                  }}
                >
                  <AccordionItem key="q" title={t("questionnaireEdit")}>
                    <QuestionnaireForm
                      initial={state.questionnaire}
                      locked={
                        course.status === "draft" ? [] : DRAFT_ONLY_FIELDS
                      }
                      submitLabel={t("form.save")}
                      onSubmit={saveQuestionnaire}
                    />
                  </AccordionItem>
                </Accordion>
              </section>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
