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
  Radio,
  RadioGroup,
  Spinner,
  Textarea,
} from "@heroui/react";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { useTranslation } from "next-i18next";
import { useEffect, useMemo, useState } from "react";

import Markdown, { Citations, READING } from "./markdown";

import { Blaze } from "@/components/blaze";
import { Eyebrow } from "@/components/eyebrow";
import { field, radio } from "@/components/field";
import { useExplanations } from "@/features/adaptation/explain";
import CodeTask from "@/features/code-runner/code-task";
import { api } from "@/lib/api";

type Of<T extends ResourceDto["type"]> = Extract<ResourceDto, { type: T }>;
/** Sends an attempt; resolves once the course has been reloaded, rejects after showing the error. */
export type Submit = (body: unknown) => Promise<AttemptDto>;

type Props<T extends ResourceDto["type"]> = {
  course: CourseDto;
  resource: Of<T>;
  submit: Submit;
  /** Small label above the card's title: where the resource sits in the course. */
  eyebrow: React.ReactNode;
};

const percent = (score = 0) => Math.round(score * 100);

/** One resource per card. A lecture's "mark as read" lives in the page footer with the other actions. */
export function ResourceView(props: {
  course: CourseDto;
  resource: ResourceDto;
  submit: Submit;
  eyebrow: React.ReactNode;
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

/** The white card a resource is shown on: eyebrow (and, for a lecture, its controls), then a task's title. */
function Sheet({
  eyebrow,
  title,
  actions,
  children,
}: {
  eyebrow: React.ReactNode;
  title?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <article className="surface flex min-w-0 flex-col gap-6 rounded-2xl p-5 sm:p-10 lg:px-12">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <Eyebrow>{eyebrow}</Eyebrow>
          {actions}
        </div>
        {title && (
          <h2 className="text-[1.5rem] leading-tight sm:text-[1.75rem]">
            {title}
          </h2>
        )}
      </div>
      {children}
    </article>
  );
}

function Lecture({ course, resource, eyebrow }: Props<"lecture">) {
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
  const { controls, results } = useExplanations(course.id, resource);

  return (
    <>
      <Sheet actions={controls} eyebrow={eyebrow}>
        {ungrounded && (
          <p className="flex max-w-prose gap-3.5 rounded-[10px] bg-blaze-tint px-5 py-4 text-blaze-ink">
            <span className="mt-0.5">
              <Blaze className="border-blaze-text" height={20} />
            </span>
            <span>
              <strong className="font-semibold">
                {t("lecture.ungrounded")}.
              </strong>{" "}
              {t("lecture.ungroundedHint")}
            </span>
          </p>
        )}
        <Markdown citations={cite} className={READING} text={markdown} />
        {!ungrounded && references.length > 0 && (
          <section className="flex flex-col gap-3 border-t border-divider pt-5">
            <h2 className="text-medium">{t("lecture.references")}</h2>
            <ol className="flex flex-col gap-3 text-[0.9375rem] [overflow-wrap:anywhere]">
              {references.map((ref) => (
                <li
                  key={ref.n}
                  className="-mx-2 flex scroll-mt-24 gap-3 rounded-medium px-2 py-1 target:bg-primary-50"
                  id={`${prefix}-${ref.n}`}
                >
                  <span className="shrink-0 pt-0.5 font-mono text-tiny font-medium text-default-500">
                    [{ref.n}]
                  </span>
                  <span className="min-w-0">
                    {ref.title ? (
                      <>
                        {ref.url ? (
                          <a
                            className="font-medium text-primary underline underline-offset-2"
                            href={ref.url}
                            rel="noopener noreferrer"
                            target="_blank"
                          >
                            {ref.title}
                          </a>
                        ) : (
                          <span className="font-medium">{ref.title}</span>
                        )}
                        {ref.excerpt && (
                          <blockquote className="mt-0.5 text-default-500">
                            {ref.excerpt}
                          </blockquote>
                        )}
                      </>
                    ) : (
                      <span className="text-default-500">
                        {t("lecture.unavailable")}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </Sheet>
      {results}
    </>
  );
}

// Options are full-width rows; after a check they stay fully legible (not the faded disabled look).
const ROW =
  "m-0 w-full max-w-full min-h-11 gap-0 rounded-medium border bg-content1 px-4 py-3 data-[disabled=true]:opacity-100 data-[hover=true]:bg-content2";
const ROW_IDLE =
  "border-default-300 data-[selected=true]:border-primary data-[selected=true]:bg-primary-50";

function Mcq({ course, resource, submit, eyebrow }: Props<"mcq">) {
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

  const mark = (i: number) =>
    !shown
      ? undefined
      : correct.includes(i)
        ? "right"
        : selected.includes(String(i))
          ? "wrong"
          : undefined;
  const rowClass = (i: number) =>
    `${ROW} ${mark(i) === "right" ? "border-primary bg-primary-50" : mark(i) === "wrong" ? "border-danger bg-danger-50" : ROW_IDLE}`;
  const label = (option: string, i: number) => (
    <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <Markdown className="[&_p]:inline" text={option} />
      {mark(i) === "right" && (
        <span className="inline-flex items-center gap-1.5 text-small font-medium text-primary">
          <CheckIcon aria-hidden size={16} strokeWidth={2.4} />
          {t("mcq.isCorrect")}
        </span>
      )}
      {mark(i) === "wrong" && (
        <span className="inline-flex items-center gap-1.5 text-small font-medium text-danger-600">
          <XIcon aria-hidden size={16} strokeWidth={2.4} />
          {t("mcq.yourWrong")}
        </span>
      )}
    </span>
  );
  const groupProps = {
    isDisabled: answered || busy,
    label: <Markdown className="text-large text-foreground" text={question} />,
    description: t(multiple ? "mcq.chooseMany" : "mcq.chooseOne"),
    classNames: {
      wrapper: "gap-2.5",
      label: "mb-2",
      description: "text-default-500",
    },
  };
  const right = attempt?.score === 1;

  return (
    <Sheet eyebrow={eyebrow} title={t("types.mcq")}>
      {multiple ? (
        <CheckboxGroup
          {...groupProps}
          value={selected}
          onValueChange={setSelected}
        >
          {options.map((o, i) => (
            <Checkbox
              key={i}
              classNames={{
                base: rowClass(i),
                wrapper: "me-3 before:border-default-400",
                label: "ms-0 w-full",
              }}
              value={String(i)}
            >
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
            <Radio
              key={i}
              classNames={{
                ...radio,
                base: rowClass(i),
                labelWrapper: "ms-3 flex-1",
              }}
              value={String(i)}
            >
              {label(o, i)}
            </Radio>
          ))}
        </RadioGroup>
      )}
      <div aria-live="polite">
        {shown && (
          <div className="flex flex-col gap-3">
            <p
              className={`flex items-center gap-2 text-large font-semibold ${right ? "text-primary" : "text-danger-600"}`}
            >
              {right ? (
                <CheckCircle2Icon aria-hidden size={22} />
              ) : (
                <XCircleIcon aria-hidden size={22} />
              )}
              {t(right ? "mcq.right" : "mcq.wrong")}
            </p>
            {explanation && (
              <div className="flex flex-col gap-1.5 rounded-medium bg-content2 px-5 py-4">
                <Eyebrow>{t("mcq.explanation")}</Eyebrow>
                <Markdown text={explanation} />
              </div>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {answered ? (
          <Button
            className="bg-content1"
            variant="bordered"
            onPress={() => {
              setAnswered(false);
              setSelected([]);
            }}
          >
            {t("mcq.retry")}
          </Button>
        ) : (
          <Button
            className="font-semibold"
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
    </Sheet>
  );
}

function TextTask({
  course,
  resource,
  submit,
  eyebrow,
}: Props<"open" | "practice">) {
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
    <Sheet eyebrow={eyebrow} title={t(`types.${resource.type}`)}>
      <Markdown className="text-large" text={statement} />
      <section className="flex flex-col gap-2">
        <h3 className="font-sans text-small font-semibold tracking-normal">
          {t("text.rubric")}
        </h3>
        <ul className="flex flex-col divide-y divide-divider rounded-medium border border-divider text-small">
          {content.rubric.map((r, i) => (
            <li key={i} className="flex justify-between gap-4 px-4 py-2.5">
              <span className="min-w-0">{r.criterion}</span>
              <span className="shrink-0 font-mono text-default-500">
                {t("text.upTo", { max: r.maxPoints })}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <Textarea
        {...field}
        isDisabled={busy}
        label={t("text.answer")}
        labelPlacement="outside"
        maxLength={10000}
        minRows={6}
        value={text}
        onValueChange={setText}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button
          className="font-semibold"
          color="primary"
          isDisabled={!text.trim() || left === 0}
          isLoading={busy}
          onPress={send}
        >
          {t("text.submit")}
        </Button>
        <span className="font-mono text-tiny text-default-500">
          {left > 0 ? t("text.triesLeft", { count: left }) : t("text.noTries")}
        </span>
      </div>
      <div aria-live="polite" className="flex flex-col gap-3">
        {busy && (
          <div className="flex items-center gap-3 rounded-medium bg-content2 px-5 py-4 text-default-500">
            <Spinner size="sm" /> {t("text.grading")}
          </div>
        )}
        {!busy && attempt?.status === "pending" && (
          <p className="flex gap-3 rounded-medium bg-blaze-tint px-5 py-4 text-small text-blaze-ink">
            <ClockIcon aria-hidden className="mt-0.5 shrink-0" size={18} />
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
    </Sheet>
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
    <div className="flex flex-col gap-5 border-t border-divider pt-6">
      <p className="font-heading text-[1.75rem] font-semibold leading-tight tracking-[-0.02em]">
        {t("text.score", { percent: percent(score) })}
      </p>
      <div className="overflow-x-auto rounded-medium border border-divider">
        <table className="w-full text-small">
          <thead className="bg-content2">
            <tr className="text-left">
              <th className="px-4 py-2.5 font-semibold">
                {t("text.criterion")}
              </th>
              <th className="px-4 py-2.5 text-right font-semibold">
                {t("text.pointsHeader")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rubric.map((r, i) => (
              <tr key={i} className="border-t border-divider">
                <td className="px-4 py-2.5">{r.criterion}</td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono">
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
      <div className="flex flex-col gap-1">
        <h3 className="font-sans text-small font-semibold tracking-normal">
          {t("text.comment")}
        </h3>
        <p className="max-w-prose">{feedback.comment}</p>
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="font-sans text-small font-semibold tracking-normal">
          {t("text.mistakes")}
        </h3>
        {feedback.mistakes.length ? (
          <ul className="flex max-w-prose list-disc flex-col gap-1 pl-5">
            {feedback.mistakes.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        ) : (
          <p>{t("text.noMistakes")}</p>
        )}
      </div>
    </div>
  );
}

function Code({ course, resource, submit, eyebrow }: Props<"code">) {
  const { t } = useTranslation("courseView");
  const attempt = resource.attempt;
  const saved = attempt?.feedback as CodeFeedback | undefined;
  const [busy, setBusy] = useState(false);

  return (
    <Sheet eyebrow={eyebrow} title={t("types.code")}>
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
        <p className="font-mono text-tiny text-default-500">
          {t("code.saved", {
            passed: saved.passed,
            total: saved.total,
            percent: percent(attempt?.score),
          })}
        </p>
      )}
      {resource.content.solution && (
        <details className="group rounded-medium border border-divider">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 font-medium">
            {t("code.solution")}
            <ChevronDownIcon
              aria-hidden
              className="ml-auto shrink-0 transition-transform group-open:rotate-180"
              size={18}
            />
          </summary>
          <pre className="mx-4 mb-4 overflow-x-auto rounded-[10px] bg-code px-5 py-4 font-mono text-small leading-relaxed text-code-fg">
            {resource.content.solution}
          </pre>
        </details>
      )}
      <History course={course} resource={resource} />
    </Sheet>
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
      className="group border-t border-divider text-small"
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 pt-1 font-medium text-default-500">
        {t("history.show")}
        <ChevronDownIcon
          aria-hidden
          className="ml-auto shrink-0 transition-transform group-open:rotate-180"
          size={18}
        />
      </summary>
      {!items ? (
        <Spinner className="mt-1" size="sm" />
      ) : (
        <ol className="flex flex-col divide-y divide-divider">
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap gap-x-4 py-2">
              <time
                className="font-mono text-tiny leading-5 text-default-500"
                dateTime={a.createdAt}
              >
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
 * "reinforce / continue" and "skip" offers at the top of the page, from the same ModuleFinishedDto.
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
      className="surface flex flex-col gap-4 border-primary-200 p-5 sm:flex-row sm:items-center sm:p-6"
      role="status"
    >
      <CheckCircle2Icon
        aria-hidden
        className="hidden shrink-0 text-primary sm:block"
        size={28}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-heading text-large font-semibold">
          {t("finished.title", { title: title(result.moduleId) })}
        </p>
        <p className="text-default-500">
          {opened
            ? t("finished.opened", { title: title(opened) })
            : result.offer
              ? t("finished.offer")
              : t("finished.last")}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {opened && (
          <Button
            className="font-semibold"
            color="primary"
            endContent={<ArrowRightIcon aria-hidden size={18} />}
            onPress={() => onGo(opened)}
          >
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
