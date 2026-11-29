import type {
  CreationDto,
  JobDto,
  SyllabusDto,
  SyllabusEditBody,
} from "@stezhka/shared";

import { Button, Input, Textarea } from "@heroui/react";
import {
  AlertTriangleIcon,
  ArrowDownIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  Trash2Icon,
} from "lucide-react";
import { useTranslation } from "next-i18next";
import { useState } from "react";

import { JobStatus } from "./job";

import { field } from "@/components/field";
import { MasteryBar } from "@/components/mastery-bar";

/** Calls a wizard endpoint and applies the returned state; false (after a toast) when it failed. */
export type Act = (
  path: string,
  body?: unknown,
  method?: "POST" | "PUT" | "PATCH",
) => Promise<boolean>;

/** Initial mastery per sub-topic: the result screen of the diagnostic (FR-12). */
export function MasteryPanel({ state }: { state: CreationDto }) {
  const { t } = useTranslation("courseCreation");

  if (!state.mastery.length) return null;

  return (
    <section className="surface flex flex-col gap-3.5 p-5">
      <h2 className="text-base">{t("mastery.title")}</h2>
      <ul className="flex flex-col gap-3.5">
        {state.course.topics.map((topic) => {
          const p =
            state.mastery.find((m) => m.topic === topic.id)?.probability ?? 0;

          return (
            <li key={topic.id}>
              <MasteryBar
                label={topic.title}
                state={p >= state.course.targetMastery ? "reached" : "learning"}
                value={p}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Plan({
  syllabus,
  state,
}: {
  syllabus: SyllabusDto;
  state: CreationDto;
}) {
  const { t } = useTranslation("courseCreation");
  const topicTitle = (id: string) =>
    state.course.topics.find((x) => x.id === id)?.title ?? id;

  return (
    <ol className="flex flex-col gap-3">
      {syllabus.modules.map((m, i) => (
        <li key={m.id} className="surface flex gap-4 p-5">
          <span
            aria-hidden
            className="w-7 shrink-0 pt-0.5 font-mono text-[0.9375rem] font-medium text-default-500"
          >
            {String(i + 1).padStart(2, "0")}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="break-words text-[1.1875rem] leading-snug">
                <span className="sr-only">{i + 1}. </span>
                {m.title}
              </h3>
              <span className="font-mono text-[0.8125rem] font-medium text-default-500">
                {t("syllabus.hours", { h: m.hours })}
              </span>
            </div>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-[0.9375rem] text-default-700">
              {m.objectives.map((o) => (
                <li key={o.id}>
                  {o.text}{" "}
                  <span className="text-default-500">
                    · {topicTitle(o.topic)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </li>
      ))}
    </ol>
  );
}

function PlanEditor({
  syllabus,
  onCancel,
  onSave,
}: {
  syllabus: SyllabusDto;
  onCancel: () => void;
  onSave: (body: SyllabusEditBody) => Promise<void>;
}) {
  const { t } = useTranslation("courseCreation");
  const [modules, setModules] = useState<SyllabusEditBody["modules"]>(() =>
    syllabus.modules.map(({ id, title, objectives }) => ({
      id,
      title,
      objectives: objectives.map(({ id, text }) => ({ id, text })),
    })),
  );
  const [busy, setBusy] = useState(false);
  const invalid = modules.some(
    (m) => !m.title.trim() || m.objectives.some((o) => !o.text.trim()),
  );

  const move = (i: number, by: number) =>
    setModules((ms) => {
      const next = [...ms];

      [next[i], next[i + by]] = [next[i + by], next[i]];

      return next;
    });
  const patch = (i: number, change: Partial<SyllabusEditBody["modules"][0]>) =>
    setModules((ms) => ms.map((m, k) => (k === i ? { ...m, ...change } : m)));

  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3">
        {modules.map((m, i) => (
          <li key={m.id} className="surface flex flex-col gap-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap">
              <Input
                {...field}
                isRequired
                className="basis-full sm:basis-auto"
                errorMessage={!m.title.trim() ? " " : undefined}
                isInvalid={!m.title.trim()}
                label={t("syllabus.moduleTitle", { n: i + 1 })}
                maxLength={200}
                size="sm"
                value={m.title}
                onValueChange={(title) => patch(i, { title })}
              />
              <Button
                isIconOnly
                aria-label={t("syllabus.moveUp", { n: i + 1 })}
                isDisabled={i === 0}
                variant="bordered"
                onPress={() => move(i, -1)}
              >
                <ArrowUpIcon size={16} />
              </Button>
              <Button
                isIconOnly
                aria-label={t("syllabus.moveDown", { n: i + 1 })}
                isDisabled={i === modules.length - 1}
                variant="bordered"
                onPress={() => move(i, 1)}
              >
                <ArrowDownIcon size={16} />
              </Button>
              <Button
                isIconOnly
                aria-label={t("syllabus.remove", { n: i + 1 })}
                className="text-danger-600"
                isDisabled={modules.length === 1}
                variant="bordered"
                onPress={() => setModules((ms) => ms.filter((_, k) => k !== i))}
              >
                <Trash2Icon size={16} />
              </Button>
            </div>
            {m.objectives.map((o, j) => (
              <Textarea
                key={o.id}
                {...field}
                isRequired
                aria-label={t("syllabus.objective", { n: j + 1, m: i + 1 })}
                isInvalid={!o.text.trim()}
                maxLength={500}
                minRows={1}
                size="sm"
                value={o.text}
                onValueChange={(text) =>
                  patch(i, {
                    objectives: m.objectives.map((x) =>
                      x.id === o.id ? { ...x, text } : x,
                    ),
                  })
                }
              />
            ))}
          </li>
        ))}
      </ol>
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button variant="bordered" onPress={onCancel}>
          {t("syllabus.cancel")}
        </Button>
        <Button
          className="font-semibold"
          color="primary"
          isDisabled={invalid}
          isLoading={busy}
          onPress={async () => {
            setBusy(true);
            try {
              await onSave({ modules });
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("syllabus.save")}
        </Button>
      </div>
    </div>
  );
}

/** UC-5: wait for the syllabus, see the fit warning, edit, regenerate with a comment, approve. */
export function SyllabusStep({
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
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<"regenerate" | "approve" | null>(null);
  const { syllabus } = state;
  const running = job?.status === "queued" || job?.status === "running";
  const base = `/courses/${state.course.id}/syllabus`;
  const topicTitle = (id: string) =>
    state.course.topics.find((x) => x.id === id)?.title ?? id;

  const run = async (
    kind: "regenerate" | "approve",
    fn: () => Promise<unknown>,
  ) => {
    setBusy(kind);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="flex flex-col gap-5">
      <h2 className="text-[1.75rem] leading-tight tracking-[-0.02em] sm:text-[2.125rem]">
        {t("syllabus.title")}
      </h2>
      {job && (
        <JobStatus job={job} reconnecting={reconnecting} onRetried={reload} />
      )}
      {!syllabus && !running && job?.status !== "failed" && (
        // No job at all (e.g. interrupted before it was queued): start one.
        <Button
          className="self-start font-semibold"
          color="primary"
          isLoading={busy === "regenerate"}
          onPress={() => run("regenerate", () => act(base, {}))}
        >
          {t("syllabus.generateFirst")}
        </Button>
      )}
      {syllabus && !running && (
        <>
          <p className="-mt-2 max-w-prose text-default-500">
            {t("syllabus.summary", {
              count: syllabus.modules.length,
              hours: syllabus.modules.reduce((s, m) => s + m.hours, 0),
            })}
          </p>
          {!syllabus.fits && (
            <div
              className="flex gap-3.5 rounded-xl bg-blaze-tint px-5 py-4 text-blaze-ink"
              role="alert"
            >
              <AlertTriangleIcon
                aria-hidden
                className="mt-0.5 shrink-0 text-blaze-text"
                size={22}
              />
              <span>{t("syllabus.doesNotFit", syllabus)}</span>
            </div>
          )}
          {editing ? (
            <PlanEditor
              syllabus={syllabus}
              onCancel={() => setEditing(false)}
              onSave={async (body) => {
                if (await act(base, body, "PUT")) setEditing(false);
              }}
            />
          ) : (
            <Plan state={state} syllabus={syllabus} />
          )}
          {syllabus.dropped.length > 0 && (
            <div className="rounded-large border border-dashed border-ahead px-5 py-4 text-[0.9375rem] text-default-500">
              <h3 className="text-[0.9375rem] text-foreground">
                {t("syllabus.dropped")}
              </h3>
              <ul className="mt-1 list-disc pl-5">
                {syllabus.dropped.map((d) => (
                  <li key={d.topic}>
                    {topicTitle(d.topic)} — {d.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!editing && (
            <>
              <div className="surface flex flex-col gap-3 p-5">
                <Textarea
                  {...field}
                  description={t("syllabus.commentHint")}
                  isDisabled={!syllabus.regenerationsLeft}
                  label={t("syllabus.comment")}
                  maxLength={1000}
                  minRows={2}
                  value={comment}
                  onValueChange={setComment}
                />
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="font-mono text-[0.8125rem] text-default-500">
                    {syllabus.regenerationsLeft
                      ? t("syllabus.regenerationsLeft", {
                          n: syllabus.regenerationsLeft,
                        })
                      : t("syllabus.noRegenerations")}
                  </span>
                  <Button
                    isDisabled={!syllabus.regenerationsLeft || !!busy}
                    isLoading={busy === "regenerate"}
                    variant="bordered"
                    onPress={() =>
                      run("regenerate", async () => {
                        if (await act(base, comment.trim() ? { comment } : {}))
                          setComment("");
                      })
                    }
                  >
                    {t("syllabus.regenerate")}
                  </Button>
                </div>
              </div>
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
                <Button
                  className="h-12 px-5 text-medium"
                  variant="bordered"
                  onPress={() => setEditing(true)}
                >
                  {t("syllabus.edit")}
                </Button>
                <Button
                  className="h-12 px-6 text-medium font-semibold"
                  color="primary"
                  endContent={
                    <ArrowRightIcon aria-hidden size={18} strokeWidth={2.2} />
                  }
                  isDisabled={!!busy}
                  isLoading={busy === "approve"}
                  onPress={() => run("approve", () => act(`${base}/approve`))}
                >
                  {t("syllabus.approve")}
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** The approved plan; starting content generation belongs to the next step. */
export function ApprovedStep({ state, act }: { state: CreationDto; act: Act }) {
  const { t } = useTranslation("courseCreation");
  const [busy, setBusy] = useState(false);

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <h2 className="text-[1.75rem] leading-tight tracking-[-0.02em] sm:text-[2.125rem]">
          {t("approved.title")}
        </h2>
        <p className="max-w-prose text-default-500">{t("approved.text")}</p>
      </div>
      {state.syllabus && <Plan state={state} syllabus={state.syllabus} />}
      <Button
        className="h-12 self-end px-6 text-medium font-semibold"
        color="primary"
        endContent={<ArrowRightIcon aria-hidden size={18} strokeWidth={2.2} />}
        isLoading={busy}
        onPress={async () => {
          setBusy(true);
          try {
            await act(`/courses/${state.course.id}/generate`);
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("approved.generate")}
      </Button>
    </section>
  );
}
