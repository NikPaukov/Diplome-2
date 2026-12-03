import type { AdaptationDto, CourseDto, MasteryDto } from "@stezhka/shared";

import { Button, Slider } from "@heroui/react";
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useState } from "react";

import { showError } from "./offer";

import { Eyebrow } from "@/components/eyebrow";
import { MasteryBar, MasteryState } from "@/components/mastery-bar";
import { moduleLabel, resourceLabel } from "@/features/course-view/sidebar";
import { api } from "@/lib/api";

const pct = (p: number) => Math.round(p * 100);
const RECENT = 4;
const STATE_TEXT: Record<MasteryState, string> = {
  reached: "mastery.reached",
  below: "mastery.weak",
  learning: "mastery.learning",
};

/** Below the target is "below" once every main module teaching the topic is behind, "learning" until then. */
function topicState(
  course: CourseDto,
  topic: string,
  probability: number,
  target: number,
): MasteryState {
  if (probability >= target) return "reached";
  const modules = course.modules.filter(
    (m) => m.kind === "main" && m.objectives.some((o) => o.topic === topic),
  );

  return modules.length &&
    modules.every((m) => m.status === "completed" || m.status === "skipped")
    ? "below"
    : "learning";
}

/** One topic against a bar (the target or a threshold). The bar is drawn; the sentence before it is what is spoken. */
export function TopicBar({
  title,
  probability,
  bar,
  state,
  note,
  spoken,
}: {
  title: string;
  probability: number;
  bar: number;
  state: MasteryState;
  /** Shown after the value; defaults to the state for anything but "reached". */
  note?: string;
  /** Replaces the default spoken sentence. */
  spoken?: string;
}) {
  const { t, i18n } = useTranslation("adaptation");
  const stateText = t(STATE_TEXT[state]);

  return (
    <div>
      <p className="sr-only">
        {spoken ??
          `${t("mastery.bar", { title, percent: pct(probability), target: pct(bar) })}. ${stateText}`}
      </p>
      <div aria-hidden>
        <MasteryBar
          label={title}
          note={
            note ??
            (state === "reached"
              ? undefined
              : stateText.toLocaleLowerCase(i18n.language))
          }
          state={state}
          target={bar}
          value={probability}
        />
      </div>
    </div>
  );
}

/**
 * FR-27: P(L) per sub-topic against the learner's target, with its latest changes and what caused them; the target
 * can be changed here (FR-29). Refreshed with the course after every attempt.
 */
export function MasteryPanel({
  course,
  onChanged,
}: {
  course: CourseDto;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation("adaptation");
  const title = (id: string) =>
    course.topics.find((x) => x.id === id)?.title ?? id;
  const changed = course.mastery.filter((m) => m.history.length > 0);

  return (
    <section
      aria-labelledby="mastery-title"
      className="surface flex flex-col gap-4 p-5"
    >
      <h2 className="text-medium" id="mastery-title">
        {t("mastery.title")}
      </h2>
      {course.mastery.length === 0 && (
        <p className="text-small text-default-500">{t("mastery.empty")}</p>
      )}
      {course.mastery.map((m) => (
        <TopicBar
          key={m.topic}
          bar={course.targetMastery}
          probability={m.probability}
          state={topicState(
            course,
            m.topic,
            m.probability,
            course.targetMastery,
          )}
          title={title(m.topic)}
        />
      ))}
      <p className="text-tiny text-default-500">{t("mastery.meaning")}</p>
      {changed.length > 0 && (
        <details className="group border-t border-divider pt-1 text-small">
          <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 font-medium">
            {t("mastery.changes")}
            <ChevronDownIcon
              aria-hidden
              className="ml-auto shrink-0 transition-transform group-open:rotate-180"
              size={18}
            />
          </summary>
          <div className="flex flex-col gap-4 pb-2 pt-1">
            {changed.map((m) => (
              <Changes
                key={m.topic}
                course={course}
                mastery={m}
                title={title(m.topic)}
              />
            ))}
          </div>
        </details>
      )}
      <Target course={course} onChanged={onChanged} />
    </section>
  );
}

/** Phones: the topics of the module being studied, where the learner sees them; the full panel is in the contents. */
export function MasterySummary({
  course,
  topics,
}: {
  course: CourseDto;
  topics: string[];
}) {
  const { t } = useTranslation("adaptation");
  const list = course.mastery.filter((m) => topics.includes(m.topic));

  if (!list.length) return null;

  return (
    <section
      aria-labelledby="mastery-summary"
      className="surface flex flex-col gap-3 p-4 lg:hidden"
    >
      <h2 id="mastery-summary">
        <Eyebrow>
          {t("mastery.summary", { percent: pct(course.targetMastery) })}
        </Eyebrow>
      </h2>
      {list.map((m) => (
        <TopicBar
          key={m.topic}
          bar={course.targetMastery}
          probability={m.probability}
          state={topicState(
            course,
            m.topic,
            m.probability,
            course.targetMastery,
          )}
          title={course.topics.find((x) => x.id === m.topic)?.title ?? m.topic}
        />
      ))}
    </section>
  );
}

function Changes({
  course,
  mastery,
  title,
}: {
  course: CourseDto;
  mastery: MasteryDto;
  title: string;
}) {
  const { t } = useTranslation("adaptation");
  const { t: tc } = useTranslation("courseView");
  const task = (id?: string) => {
    for (const m of course.modules) {
      const r = m.resources.find((x) => x.id === id);

      if (r) return `${moduleLabel(course, m, tc)} · ${resourceLabel(r, tc)}`;
    }

    return id ? t("mastery.removedTask") : t("mastery.diagnostic");
  };
  const recent = mastery.history.slice(-RECENT).reverse();

  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="font-sans text-small font-semibold tracking-normal">
        {title}
      </h3>
      <ul className="flex flex-col gap-1.5 text-tiny text-default-500">
        {recent.map((h, i) => (
          <li key={`${h.at}:${i}`} className="flex items-start gap-1.5">
            {(h.correct ?? (h.score ?? 0) >= 1) ? (
              <CheckIcon
                aria-label={t("mastery.right")}
                className="mt-0.5 shrink-0 text-primary"
                role="img"
                size={14}
              />
            ) : (
              <XIcon
                aria-label={t("mastery.wrong")}
                className="mt-0.5 shrink-0 text-danger-600"
                role="img"
                size={14}
              />
            )}
            <span className="min-w-0 flex-1">{task(h.resourceId)}</span>
            <span className="shrink-0 font-mono text-foreground">
              → {pct(h.probability)} %
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Target({
  course,
  onChanged,
}: {
  course: CourseDto;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation("adaptation");
  const [value, setValue] = useState<number>();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api<AdaptationDto>(`/courses/${course.id}/target`, {
        method: "PATCH",
        body: { targetMastery: value },
        toast: false,
      });
      await onChanged();
      setValue(undefined);
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };

  if (value === undefined)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-3 text-small">
        <span>
          {t("mastery.target", { percent: pct(course.targetMastery) })}
        </span>
        <Button
          className="text-primary"
          size="sm"
          variant="light"
          onPress={() => setValue(course.targetMastery)}
        >
          {t("mastery.change")}
        </Button>
      </div>
    );

  return (
    <div className="flex flex-col gap-3 rounded-medium bg-content2 p-4">
      <Slider
        formatOptions={{ style: "percent" }}
        label={t("mastery.targetLabel")}
        maxValue={0.95}
        minValue={0.5}
        size="sm"
        step={0.05}
        value={value}
        onChange={(v) => setValue(Math.round((v as number) * 100) / 100)}
      />
      <p className="text-tiny text-default-500">{t("mastery.targetHint")}</p>
      <div className="flex justify-end gap-2">
        <Button
          className="bg-content1"
          size="sm"
          variant="bordered"
          onPress={() => setValue(undefined)}
        >
          {t("mastery.cancel")}
        </Button>
        <Button color="primary" isLoading={busy} size="sm" onPress={save}>
          {t("mastery.save")}
        </Button>
      </div>
    </div>
  );
}
