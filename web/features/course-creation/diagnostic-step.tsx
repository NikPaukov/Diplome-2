import type { CreationDto, JobDto } from "@stezhka/shared";

import { Button, Radio, RadioGroup } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { FormEvent, useState } from "react";

import { JobStatus } from "./job";
import { type Act } from "./syllabus-step";

const DONT_KNOW = "-";

/** UC-4: start or skip the test, wait for the questions, answer them. */
export function DiagnosticStep({
  state,
  job,
  reconnecting,
  act,
  reload,
}: {
  state: CreationDto;
  job: JobDto | null;
  reconnecting: boolean;
  act: Act;
  reload: () => void;
}) {
  const { t } = useTranslation("courseCreation");
  const [busy, setBusy] = useState<"start" | "skip" | "submit" | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const questions = state.diagnostic;
  const base = `/courses/${state.course.id}/diagnostic`;

  const run = async (
    kind: "start" | "skip" | "submit",
    fn: () => Promise<unknown>,
  ) => {
    setBusy(kind);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  const skipButton = (
    <Button
      isDisabled={!!busy && busy !== "skip"}
      isLoading={busy === "skip"}
      variant="flat"
      onPress={() => run("skip", () => act(`${base}/skip`))}
    >
      {t("diagnostic.skip")}
    </Button>
  );

  if (!questions) {
    const generating = job && job.status !== "done";

    return (
      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">{t("diagnostic.title")}</h2>
        <p className="text-default-600">
          {t("diagnostic.intro", { n: state.course.topics.length * 2 })}
        </p>
        {job && (
          <JobStatus job={job} reconnecting={reconnecting} onRetried={reload} />
        )}
        {job?.status === "failed" && (
          <p className="text-small text-default-600">
            {t("diagnostic.failedSkip")}
          </p>
        )}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          {skipButton}
          {!generating && (
            <Button
              color="primary"
              isDisabled={!!busy}
              isLoading={busy === "start"}
              onPress={() => run("start", () => act(base))}
            >
              {t("diagnostic.start")}
            </Button>
          )}
        </div>
      </section>
    );
  }

  const topicTitle = (id: string) =>
    state.course.topics.find((x) => x.id === id)?.title ?? id;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run("submit", () =>
      act(`${base}/answers`, {
        answers: Object.fromEntries(
          questions.map((q) => [
            q.id,
            answers[q.id] && answers[q.id] !== DONT_KNOW
              ? Number(answers[q.id])
              : null,
          ]),
        ),
      }),
    );
  };

  return (
    <form className="flex flex-col gap-6" onSubmit={submit}>
      <h2 className="text-xl font-semibold">{t("diagnostic.title")}</h2>
      <ol className="flex flex-col gap-6">
        {questions.map((q, i) => (
          <li key={q.id}>
            <RadioGroup
              description={topicTitle(q.topic)}
              label={
                <span className="flex flex-col gap-1">
                  <span className="text-tiny uppercase text-default-500">
                    {t("diagnostic.question", {
                      n: i + 1,
                      total: questions.length,
                    })}
                  </span>
                  <span className="whitespace-pre-line text-medium text-foreground">
                    {q.question}
                  </span>
                </span>
              }
              value={answers[q.id] ?? ""}
              onValueChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))}
            >
              {q.options.map((option, k) => (
                <Radio key={k} value={String(k)}>
                  {option}
                </Radio>
              ))}
              <Radio value={DONT_KNOW}>
                <span className="text-default-500">
                  {t("diagnostic.dontKnow")}
                </span>
              </Radio>
            </RadioGroup>
          </li>
        ))}
      </ol>
      <p className="text-small text-default-500">
        {t("diagnostic.unanswered")}
      </p>
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        {skipButton}
        <Button
          color="primary"
          isDisabled={!!busy}
          isLoading={busy === "submit"}
          type="submit"
        >
          {t("diagnostic.submit")}
        </Button>
      </div>
    </form>
  );
}
