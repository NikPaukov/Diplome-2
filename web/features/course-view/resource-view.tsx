import type {
  AttemptDto,
  CodeFeedback,
  CourseDto,
  GradingFeedback,
  ModuleFinishedDto,
  Page,
  ResourceDto,
} from "@stezhka/shared";

import {
  Button,
  Checkbox,
  CheckboxGroup,
  Chip,
  Radio,
  RadioGroup,
  Spinner,
  Textarea,
} from "@heroui/react";
import { CheckIcon, XIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useEffect, useMemo, useState } from "react";

import Markdown, { Citations } from "./markdown";

import CodeTask from "@/features/code-runner/code-task";
import { api } from "@/lib/api";

type Of<T extends ResourceDto["type"]> = Extract<ResourceDto, { type: T }>;
/** Sends an attempt; resolves once the course has been reloaded, rejects after showing the error. */
export type Submit = (body: unknown) => Promise<AttemptDto>;

type Props<T extends ResourceDto["type"]> = {
  course: CourseDto;
  resource: Of<T>;
  submit: Submit;
};

const percent = (score = 0) => Math.round(score * 100);

export function ResourceView(props: {
  course: CourseDto;
  resource: ResourceDto;
  submit: Submit;
}) {
  const { resource: r } = props;

  switch (r.type) {
    case "lecture":
      return <Lecture {...props} resource={r} />;
    case "mcq":
      return <Mcq {...props} resource={r} />;
    case "code":
      return <Code {...props} resource={r} />;
    default:
      return <TextTask {...props} resource={r} />;
  }
}

function Lecture({ course, resource, submit }: Props<"lecture">) {
  const { t } = useTranslation("courseView");
  const { markdown, citations, references } = resource.content;
  const ungrounded = !course.grounded || citations.length === 0;
  const prefix = `ref-${resource.id}`;
  const cite: Citations | undefined = useMemo(
    () =>
      ungrounded
        ? undefined
        : { prefix, titles: new Map(references.map((x) => [x.n, x.title])) },
    [ungrounded, prefix, JSON.stringify(references)],
  );
  const [busy, setBusy] = useState(false);

  return (
    <article className="flex flex-col gap-4">
      {ungrounded && (
        <Chip
          className="h-auto whitespace-normal py-1"
          color="warning"
          title={t("lecture.ungroundedHint")}
          variant="flat"
        >
          {t("lecture.ungrounded")}
          <span className="sr-only">. {t("lecture.ungroundedHint")}</span>
        </Chip>
      )}
      <Markdown citations={cite} text={markdown} />
      {!ungrounded && references.length > 0 && (
        <section className="border-t-1 border-default-200 pt-4">
          <h2 className="mb-2 font-semibold">{t("lecture.references")}</h2>
          <ol className="flex flex-col gap-3 text-small [overflow-wrap:anywhere]">
            {references.map((ref) => (
              <li
                key={ref.n}
                className="scroll-mt-24 rounded-medium target:bg-primary-50"
                id={`${prefix}-${ref.n}`}
              >
                <span className="font-medium">[{ref.n}] </span>
                {ref.title ? (
                  <>
                    {ref.url ? (
                      <a
                        className="text-primary underline"
                        href={ref.url}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        {ref.title}
                      </a>
                    ) : (
                      ref.title
                    )}
                    {ref.excerpt && (
                      <blockquote className="mt-1 border-l-2 border-default-300 pl-2 text-default-600">
                        {ref.excerpt}
                      </blockquote>
                    )}
                  </>
                ) : (
                  <span className="text-default-500">
                    {t("lecture.unavailable")}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      <div>
        {resource.done ? (
          <Chip
            color="success"
            startContent={<CheckIcon aria-hidden size={16} />}
            variant="flat"
          >
            {t("lecture.read")}
          </Chip>
        ) : (
          <Button
            color="primary"
            isLoading={busy}
            onPress={() => {
              setBusy(true);
              submit({ read: true })
                .catch(() => {})
                .finally(() => setBusy(false));
            }}
          >
            {t("lecture.markRead")}
          </Button>
        )}
      </div>
    </article>
  );
}

function Mcq({ course, resource, submit }: Props<"mcq">) {
  const { t } = useTranslation("courseView");
  const { question, options, multiple, correct, explanation } =
    resource.content;
  const attempt = resource.attempt;
  const [selected, setSelected] = useState<string[]>(
    attempt?.answer.selected?.map(String) ?? [],
  );
  const [answered, setAnswered] = useState(!!attempt);
  const [busy, setBusy] = useState(false);
  const shown = answered && attempt && correct;

  const check = () => {
    setBusy(true);
    submit({ selected: selected.map(Number) })
      .then(() => setAnswered(true))
      .catch(() => {})
      .finally(() => setBusy(false));
  };

  const label = (option: string, i: number) => (
    <span className="flex flex-wrap items-center gap-x-2">
      <Markdown className="[&_p]:inline" text={option} />
      {shown && correct.includes(i) && (
        <span className="inline-flex items-center gap-1 text-small text-success-600">
          <CheckIcon aria-hidden size={14} />
          {t("mcq.isCorrect")}
        </span>
      )}
      {shown && !correct.includes(i) && selected.includes(String(i)) && (
        <span className="inline-flex items-center gap-1 text-small text-danger">
          <XIcon aria-hidden size={14} />
          {t("mcq.yourWrong")}
        </span>
      )}
    </span>
  );
  const groupProps = {
    isDisabled: answered || busy,
    label: <Markdown className="text-medium text-foreground" text={question} />,
    description: t(multiple ? "mcq.chooseMany" : "mcq.chooseOne"),
  };

  return (
    <div className="flex flex-col gap-4">
      {multiple ? (
        <CheckboxGroup
          {...groupProps}
          value={selected}
          onValueChange={setSelected}
        >
          {options.map((o, i) => (
            <Checkbox key={i} value={String(i)}>
              {label(o, i)}
            </Checkbox>
          ))}
        </CheckboxGroup>
      ) : (
        <RadioGroup
          {...groupProps}
          value={selected[0] ?? ""}
          onValueChange={(v) => setSelected([v])}
        >
          {options.map((o, i) => (
            <Radio key={i} value={String(i)}>
              {label(o, i)}
            </Radio>
          ))}
        </RadioGroup>
      )}
      <div aria-live="polite">
        {shown && (
          <div
            className={`flex flex-col gap-2 rounded-medium p-3 ${attempt.score === 1 ? "bg-success-50" : "bg-danger-50"}`}
          >
            <p className="font-semibold">
              {t(attempt.score === 1 ? "mcq.right" : "mcq.wrong")}
            </p>
            {explanation && (
              <div>
                <span className="text-small text-default-600">
                  {t("mcq.explanation")}
                </span>
                <Markdown text={explanation} />
              </div>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {answered ? (
          <Button
            variant="flat"
            onPress={() => {
              setAnswered(false);
              setSelected([]);
            }}
          >
            {t("mcq.retry")}
          </Button>
        ) : (
          <Button
            color="primary"
            isDisabled={!selected.length}
            isLoading={busy}
            onPress={check}
          >
            {t("mcq.check")}
          </Button>
        )}
      </div>
      <History course={course} resource={resource} />
    </div>
  );
}

function TextTask({ course, resource, submit }: Props<"open" | "practice">) {
  const { t } = useTranslation("courseView");
  const content = resource.content;
  const statement =
    "question" in content ? content.question : content.statement;
  const attempt = resource.attempt;
  const [text, setText] = useState(attempt?.answer.text ?? "");
  const [busy, setBusy] = useState(false);
  const left = resource.gradingsLeft ?? 0;
  const feedback =
    attempt?.status === "graded"
      ? (attempt.feedback as GradingFeedback | undefined)
      : undefined;

  const send = () => {
    setBusy(true);
    submit({ text })
      .catch(() => {})
      .finally(() => setBusy(false));
  };

  return (
    <div className="flex flex-col gap-4">
      <Markdown text={statement} />
      <section>
        <h2 className="mb-1 text-small font-semibold">{t("text.rubric")}</h2>
        <ul className="list-disc pl-5 text-small text-default-600">
          {content.rubric.map((r, i) => (
            <li key={i}>
              {r.criterion} — {t("text.upTo", { max: r.maxPoints })}
            </li>
          ))}
        </ul>
      </section>
      <Textarea
        isDisabled={busy}
        label={t("text.answer")}
        labelPlacement="outside"
        maxLength={10000}
        minRows={6}
        value={text}
        onValueChange={setText}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          color="primary"
          isDisabled={!text.trim() || left === 0}
          isLoading={busy}
          onPress={send}
        >
          {t("text.submit")}
        </Button>
        <span className="text-small text-default-500">
          {left > 0 ? t("text.triesLeft", { count: left }) : t("text.noTries")}
        </span>
      </div>
      <div aria-live="polite" className="flex flex-col gap-3">
        {busy && (
          <div className="flex items-center gap-2 text-default-600">
            <Spinner size="sm" /> {t("text.grading")}
          </div>
        )}
        {!busy && attempt?.status === "pending" && (
          <p className="rounded-medium bg-warning-50 p-3 text-small text-warning-800">
            {t("text.pending")}
          </p>
        )}
        {!busy && attempt && feedback && (
          <GradingResult
            feedback={feedback}
            rubric={content.rubric}
            score={attempt.score}
          />
        )}
      </div>
      <History course={course} resource={resource} />
    </div>
  );
}

function GradingResult({
  feedback,
  rubric,
  score,
}: {
  feedback: GradingFeedback;
  rubric: { criterion: string; maxPoints: number }[];
  score?: number;
}) {
  const { t } = useTranslation("courseView");

  return (
    <div className="flex flex-col gap-3 rounded-medium bg-default-50 p-3">
      <p className="text-lg font-semibold">
        {t("text.score", { percent: percent(score) })}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-small">
          <thead>
            <tr className="text-left text-default-500">
              <th className="py-1 pr-3 font-medium">{t("text.criterion")}</th>
              <th className="py-1 font-medium">{t("text.pointsHeader")}</th>
            </tr>
          </thead>
          <tbody>
            {rubric.map((r, i) => (
              <tr key={i} className="border-t-1 border-default-200">
                <td className="py-1 pr-3">{r.criterion}</td>
                <td className="whitespace-nowrap py-1">
                  {t("text.points", {
                    points: feedback.points[i],
                    max: r.maxPoints,
                  })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <h3 className="text-small font-semibold">{t("text.comment")}</h3>
        <p className="text-small">{feedback.comment}</p>
      </div>
      <div>
        <h3 className="text-small font-semibold">{t("text.mistakes")}</h3>
        {feedback.mistakes.length ? (
          <ul className="list-disc pl-5 text-small">
            {feedback.mistakes.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        ) : (
          <p className="text-small">{t("text.noMistakes")}</p>
        )}
      </div>
    </div>
  );
}

function Code({ course, resource, submit }: Props<"code">) {
  const { t } = useTranslation("courseView");
  const attempt = resource.attempt;
  const saved = attempt?.feedback as CodeFeedback | undefined;
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <CodeTask
        disabled={busy}
        initialCode={attempt?.answer.code}
        task={resource.content}
        onSubmit={(s) => {
          setBusy(true);
          submit({
            code: s.code,
            score: s.score,
            passed: s.passed,
            total: s.total,
            tests: s.tests.map(({ name, passed }) => ({ name, passed })),
          })
            .catch(() => {})
            .finally(() => setBusy(false));
        }}
      />
      {saved && (
        <p className="text-small text-default-600">
          {t("code.saved", {
            passed: saved.passed,
            total: saved.total,
            percent: percent(attempt?.score),
          })}
        </p>
      )}
      {resource.content.solution && (
        <details className="rounded-medium border-1 border-default-200 p-3">
          <summary className="cursor-pointer font-medium">
            {t("code.solution")}
          </summary>
          <pre className="mt-2 overflow-x-auto rounded-small bg-default-100 p-3 font-mono text-small">
            {resource.content.solution}
          </pre>
        </details>
      )}
      <History course={course} resource={resource} />
    </div>
  );
}

/** UC-7 alt. 4a: every attempt is kept; the list loads when opened and after each new attempt. */
function History({
  course,
  resource,
}: {
  course: CourseDto;
  resource: ResourceDto;
}) {
  const { t, i18n } = useTranslation("courseView");
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AttemptDto[]>();
  const latest = resource.attempt?.id + String(resource.attempt?.status);

  useEffect(() => {
    if (!open) return;
    api<Page<AttemptDto>>(
      `/courses/${course.id}/resources/${resource.id}/attempts?limit=50`,
    )
      .then((page) => setItems(page.items))
      .catch(() => setOpen(false));
  }, [open, latest]);

  if (!resource.attempt) return null;

  return (
    <details
      className="text-small"
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer text-default-600">
        {t("history.show")}
      </summary>
      {!items ? (
        <Spinner className="mt-2" size="sm" />
      ) : (
        <ol className="mt-2 flex flex-col gap-1">
          {items.map((a) => (
            <li key={a.id} className="flex gap-3">
              <time className="text-default-500" dateTime={a.createdAt}>
                {new Date(a.createdAt).toLocaleString(i18n.language)}
              </time>
              <span>
                {a.status === "pending"
                  ? t("history.pending")
                  : a.answer.read
                    ? t("history.read")
                    : t("history.score", { percent: percent(a.score) })}
              </span>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

/**
 * The one place that shows what happened after a module was finished. Adaptation (FR-29/30) renders its
 * "reinforce / continue" and "skip" offers here, from the same ModuleFinishedDto.
 */
export function ModuleFinishedNotice({
  course,
  result,
  onGo,
  onDismiss,
}: {
  course: CourseDto;
  result: ModuleFinishedDto;
  onGo: (moduleId: string) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation("courseView");
  const title = (id?: string) => course.modules.find((m) => m.id === id)?.title;
  const opened = result.openedModuleId;

  return (
    <div
      className="flex flex-col gap-3 rounded-large bg-success-50 p-4"
      role="status"
    >
      <p className="font-semibold">
        {t("finished.title", { title: title(result.moduleId) })}
      </p>
      <p className="text-small">
        {opened
          ? t("finished.opened", { title: title(opened) })
          : result.offer
            ? t("finished.offer")
            : t("finished.last")}
      </p>
      <div className="flex flex-wrap gap-2">
        {opened && (
          <Button color="success" onPress={() => onGo(opened)}>
            {t("finished.go")}
          </Button>
        )}
        <Button variant="light" onPress={onDismiss}>
          {t("finished.dismiss")}
        </Button>
      </div>
    </div>
  );
}
