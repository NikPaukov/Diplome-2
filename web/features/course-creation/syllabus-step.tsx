import type {
  CreationDto,
  JobDto,
  SyllabusDto,
  SyllabusEditBody,
} from "@stezhka/shared";

import { Button, Chip, Input, Progress, Textarea } from "@heroui/react";
import { ArrowDownIcon, ArrowUpIcon, Trash2Icon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useState } from "react";

import { JobStatus } from "./job";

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
    <section className="flex flex-col gap-3 rounded-large bg-content2 p-4">
      <h2 className="text-lg font-semibold">{t("mastery.title")}</h2>
      <ul className="flex flex-col gap-3">
        {state.course.topics.map((topic) => {
          const p =
            state.mastery.find((m) => m.topic === topic.id)?.probability ?? 0;

          return (
            <li key={topic.id}>
              <Progress
                showValueLabel
                color={p >= state.course.targetMastery ? "success" : "primary"}
                label={topic.title}
                size="sm"
                value={Math.round(p * 100)}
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
        <li key={m.id} className="rounded-large bg-content1 p-4 shadow-small">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-semibold">
              {i + 1}. {m.title}
            </h3>
            <Chip className="shrink-0" size="sm" variant="flat">
              {t("syllabus.hours", { h: m.hours })}
            </Chip>
          </div>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-small text-default-700">
            {m.objectives.map((o) => (
              <li key={o.id}>
                {o.text}{" "}
                <span className="text-default-500">
                  · {topicTitle(o.topic)}
                </span>
              </li>
            ))}
          </ul>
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
          <li
            key={m.id}
            className="flex flex-col gap-2 rounded-large bg-content1 p-3 shadow-small"
          >
            <div className="flex items-start gap-1">
              <Input
                isRequired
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
                size="sm"
                variant="light"
                onPress={() => move(i, -1)}
              >
                <ArrowUpIcon size={16} />
              </Button>
              <Button
                isIconOnly
                aria-label={t("syllabus.moveDown", { n: i + 1 })}
                isDisabled={i === modules.length - 1}
                size="sm"
                variant="light"
                onPress={() => move(i, 1)}
              >
                <ArrowDownIcon size={16} />
              </Button>
              <Button
                isIconOnly
                aria-label={t("syllabus.remove", { n: i + 1 })}
                color="danger"
                isDisabled={modules.length === 1}
                size="sm"
                variant="light"
                onPress={() => setModules((ms) => ms.filter((_, k) => k !== i))}
              >
                <Trash2Icon size={16} />
              </Button>
            </div>
            {m.objectives.map((o, j) => (
              <Textarea
                key={o.id}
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
        <Button variant="flat" onPress={onCancel}>
          {t("syllabus.cancel")}
        </Button>
        <Button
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
      <MasteryPanel state={state} />
      <h2 className="text-xl font-semibold">{t("syllabus.title")}</h2>
      {job && (
        <JobStatus job={job} reconnecting={reconnecting} onRetried={reload} />
      )}
      {!syllabus && !running && job?.status !== "failed" && (
        // No job at all (e.g. interrupted before it was queued): start one.
        <Button
          className="self-start"
          color="primary"
          isLoading={busy === "regenerate"}
          onPress={() => run("regenerate", () => act(base, {}))}
        >
          {t("syllabus.generateFirst")}
        </Button>
      )}
      {syllabus && !running && (
        <>
          {!syllabus.fits && (
            <div
              className="rounded-medium bg-warning-50 p-3 text-warning-800"
              role="alert"
            >
              {t("syllabus.doesNotFit", syllabus)}
            </div>
          )}
          <p className="text-default-600">
            {t("syllabus.summary", {
              count: syllabus.modules.length,
              hours: syllabus.modules.reduce((s, m) => s + m.hours, 0),
            })}
          </p>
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
            <div className="text-small text-default-600">
              <h3 className="font-semibold">{t("syllabus.dropped")}</h3>
              <ul className="list-disc pl-5">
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
              <div className="flex flex-col gap-2 rounded-large border-1 border-default-200 p-4">
                <Textarea
                  description={t("syllabus.commentHint")}
                  isDisabled={!syllabus.regenerationsLeft}
                  label={t("syllabus.comment")}
                  maxLength={1000}
                  minRows={2}
                  value={comment}
                  onValueChange={setComment}
                />
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-small text-default-500">
                    {syllabus.regenerationsLeft
                      ? t("syllabus.regenerationsLeft", {
                          n: syllabus.regenerationsLeft,
                        })
                      : t("syllabus.noRegenerations")}
                  </span>
                  <Button
                    isDisabled={!syllabus.regenerationsLeft || !!busy}
                    isLoading={busy === "regenerate"}
                    variant="flat"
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
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <Button variant="flat" onPress={() => setEditing(true)}>
                  {t("syllabus.edit")}
                </Button>
                <Button
                  color="primary"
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
      <h2 className="text-xl font-semibold">{t("approved.title")}</h2>
      <p className="text-default-600">{t("approved.text")}</p>
      {state.syllabus && <Plan state={state} syllabus={state.syllabus} />}
      <Button
        className="self-end"
        color="primary"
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
