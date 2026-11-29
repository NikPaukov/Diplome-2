import type { AdaptationDto, CourseDto, MasteryDto } from "@stezhka/shared";

import { Button, Chip, Slider } from "@heroui/react";
import { CheckIcon, XIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useState } from "react";

import { showError } from "./offer";

import { moduleLabel, resourceLabel } from "@/features/course-view/sidebar";
import { api } from "@/lib/api";

const pct = (p: number) => Math.round(p * 100);
const RECENT = 4;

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

  return (
    <section aria-labelledby="mastery-title" className="flex flex-col gap-4">
      <div>
        <h2 className="font-semibold" id="mastery-title">
          {t("mastery.title")}
        </h2>
        <p className="text-tiny text-default-500">{t("mastery.meaning")}</p>
      </div>
      {course.mastery.length === 0 && (
        <p className="text-small text-default-500">{t("mastery.empty")}</p>
      )}
      {course.mastery.map((m) => (
        <Topic
          key={m.topic}
          course={course}
          mastery={m}
          title={title(m.topic)}
        />
      ))}
      <Target course={course} onChanged={onChanged} />
    </section>
  );
}

function Topic({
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
  const reached = mastery.probability >= course.targetMastery;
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
      <div className="flex items-baseline justify-between gap-2 text-small">
        <span className="min-w-0 font-medium">{title}</span>
        <span className="shrink-0 tabular-nums">
          {pct(mastery.probability)} %
        </span>
      </div>
      <div
        aria-label={t("mastery.bar", {
          title,
          percent: pct(mastery.probability),
          target: pct(course.targetMastery),
        })}
        className="relative h-2 rounded-full bg-default-200"
        role="img"
      >
        <div
          className={`h-2 rounded-full ${reached ? "bg-success" : "bg-warning"}`}
          style={{ width: `${pct(mastery.probability)}%` }}
        />
        <div
          className="absolute -top-1 h-4 w-0.5 bg-foreground"
          style={{ left: `${pct(course.targetMastery)}%` }}
          title={t("mastery.targetMark")}
        />
      </div>
      <div className="flex items-center justify-between gap-2">
        <Chip color={reached ? "success" : "warning"} size="sm" variant="flat">
          {t(reached ? "mastery.reached" : "mastery.weak")}
        </Chip>
        <Sparkline points={mastery.history.map((h) => h.probability)} />
      </div>
      {recent.length > 0 && (
        <details className="text-tiny text-default-600">
          <summary className="cursor-pointer select-none">
            {t("mastery.changes")}
          </summary>
          <ul className="mt-1 flex flex-col gap-1">
            {recent.map((h, i) => (
              <li key={`${h.at}:${i}`} className="flex items-start gap-1">
                {(h.correct ?? (h.score ?? 0) >= 1) ? (
                  <CheckIcon
                    aria-label={t("mastery.right")}
                    className="mt-0.5 shrink-0 text-success"
                    role="img"
                    size={12}
                  />
                ) : (
                  <XIcon
                    aria-label={t("mastery.wrong")}
                    className="mt-0.5 shrink-0 text-danger"
                    role="img"
                    size={12}
                  />
                )}
                <span className="min-w-0 flex-1">{task(h.resourceId)}</span>
                <span className="shrink-0 tabular-nums">
                  → {pct(h.probability)} %
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The last changes of P(L) as a line from 0 to 100 %. Decorative: the list above it carries the same data. */
function Sparkline({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const [w, h] = [80, 20];
  const xy = points
    .map(
      (p, i) =>
        `${((i / (points.length - 1)) * w).toFixed(1)},${(h - p * h).toFixed(1)}`,
    )
    .join(" ");

  return (
    <svg
      aria-hidden
      className="text-primary"
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      width={w}
    >
      <polyline
        fill="none"
        points={xy}
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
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
      <div className="flex flex-wrap items-center justify-between gap-2 text-small">
        <span>
          {t("mastery.target", { percent: pct(course.targetMastery) })}
        </span>
        <Button
          size="sm"
          variant="flat"
          onPress={() => setValue(course.targetMastery)}
        >
          {t("mastery.change")}
        </Button>
      </div>
    );

  return (
    <div className="flex flex-col gap-2 rounded-medium bg-content2 p-3">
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
        <Button size="sm" variant="flat" onPress={() => setValue(undefined)}>
          {t("mastery.cancel")}
        </Button>
        <Button color="primary" isLoading={busy} size="sm" onPress={save}>
          {t("mastery.save")}
        </Button>
      </div>
    </div>
  );
}
