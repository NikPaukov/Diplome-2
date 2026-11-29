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
import { type Act, ApprovedStep, SyllabusStep } from "./syllabus-step";

import { SourcesStep } from "@/features/sources/SourcesStep";
import { api, ApiError } from "@/lib/api";

function Stepper({ status }: { status: CourseStatus }) {
  const { t } = useTranslation("courseCreation");
  const current = STAGES.indexOf(status as (typeof STAGES)[number]);

  return (
    <nav aria-label={t("wizardTitle")}>
      <p className="mb-2 text-small text-default-500 sm:hidden">
        {t("stageOf", { n: current + 1, total: STAGES.length })}:{" "}
        <span className="font-semibold text-foreground">
          {t(`stages.${status}`)}
        </span>
      </p>
      <ol className="flex gap-1 sm:gap-2">
        {STAGES.map((stage, i) => (
          <li
            key={stage}
            aria-current={i === current ? "step" : undefined}
            className="flex flex-1 flex-col gap-1"
          >
            <span
              className={`h-1.5 rounded-full ${i <= current ? "bg-primary" : "bg-default-200"}`}
            />
            <span
              className={`hidden text-small sm:block ${i === current ? "font-semibold" : "text-default-500"}`}
            >
              {t(`stages.${stage}`)}
            </span>
          </li>
        ))}
      </ol>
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
        <Button onPress={load}>{t("load.retry")}</Button>
      </div>
    );

  const { course } = state;

  if (!isCreationStatus(course.status))
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <p className="text-default-500">{t("done.text")}</p>
        <Button as={NextLink} color="primary" href={`/courses/${course.id}`}>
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

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold sm:text-3xl">{course.title}</h1>
        <Stepper status={course.status} />
      </div>

      {course.status === "draft" && (
        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">{t("job.steps.topics")}</h2>
          {job && (
            <JobStatus job={job} reconnecting={reconnecting} onRetried={load} />
          )}
          {!job && (
            // No job at all (the server stopped between saving the course and queueing it): start one.
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-default-600">
                {t("generation:topicsNotStarted")}
              </p>
              <Button
                color="primary"
                onPress={() => act(`/courses/${course.id}/topics`)}
              >
                {t("generation:startTopics")}
              </Button>
            </div>
          )}
          {draftJobFailed && (
            <p className="text-small text-default-600">
              {t("topics.fixQuestionnaire")}
            </p>
          )}
        </section>
      )}

      {course.status !== "draft" && course.status !== "syllabus" && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t("topics.title")}</h2>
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
        <section className="flex flex-col gap-2">
          <p className="text-default-600">{t("sources.waiting")}</p>
          <SourcesStep courseId={course.id} onDone={load} />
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

      {course.status === "approved" && <ApprovedStep act={act} state={state} />}

      {canEditQuestionnaire &&
        (course.status !== "draft" || draftJobFailed) && (
          <Accordion
            defaultExpandedKeys={draftJobFailed ? ["q"] : []}
            variant="bordered"
          >
            <AccordionItem key="q" title={t("questionnaire")}>
              <QuestionnaireForm
                initial={state.questionnaire}
                locked={course.status === "draft" ? [] : DRAFT_ONLY_FIELDS}
                submitLabel={t("form.save")}
                onSubmit={saveQuestionnaire}
              />
            </AccordionItem>
          </Accordion>
        )}
    </div>
  );
}
