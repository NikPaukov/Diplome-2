import type { CourseDto, ResourceDto } from "@stezhka/shared";

import { Chip, Progress } from "@heroui/react";
import {
  BookOpenIcon,
  CheckCircle2Icon,
  ClipboardListIcon,
  CodeIcon,
  ListChecksIcon,
  LockIcon,
  PenLineIcon,
} from "lucide-react";
import { useTranslation } from "next-i18next";

const ICONS = {
  lecture: BookOpenIcon,
  mcq: ListChecksIcon,
  open: PenLineIcon,
  practice: ClipboardListIcon,
  code: CodeIcon,
};

const STATUS_COLOR = {
  locked: "default",
  open: "primary",
  completed: "success",
  skipped: "warning",
} as const;

/** A lecture is named by its first heading; tasks by their type. */
export function resourceLabel(r: ResourceDto, t: (key: string) => string) {
  const heading =
    r.type === "lecture" && /^#{1,6}\s+(.+)$/m.exec(r.content.markdown)?.[1];

  return heading ? heading.replace(/[*_`]/g, "") : t(`types.${r.type}`);
}

export function Sidebar({
  course,
  selectedId,
  onSelect,
}: {
  course: CourseDto;
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation("courseView");

  return (
    <nav aria-label={t("contents")}>
      <ol className="flex flex-col gap-5">
        {course.modules.map((m, i) => {
          const locked = m.status === "locked";

          return (
            <li key={m.id} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2 text-tiny text-default-500">
                {t("moduleN", { n: i + 1 })}
                <Chip color={STATUS_COLOR[m.status]} size="sm" variant="flat">
                  {t(`status.${m.status}`)}
                </Chip>
                {m.kind === "remediation" && (
                  <Chip size="sm" variant="bordered">
                    {t("remediation")}
                  </Chip>
                )}
              </div>
              <h3 className="font-semibold leading-snug">{m.title}</h3>
              <Progress
                aria-label={t("moduleProgress", { title: m.title })}
                color={m.status === "completed" ? "success" : "primary"}
                size="sm"
                value={Math.round(m.progress * 100)}
              />
              <ul className="flex flex-col gap-0.5">
                {m.resources.map((r) => {
                  const Icon = ICONS[r.type];
                  const current = r.id === selectedId;

                  return (
                    <li key={r.id}>
                      <button
                        aria-current={current ? "page" : undefined}
                        className={`flex w-full items-center gap-2 rounded-medium px-2 py-1.5 text-left text-small outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 ${current ? "bg-primary-100 font-medium text-primary-800" : "hover:bg-default-100"}`}
                        disabled={locked}
                        title={locked ? t("lockedHint") : undefined}
                        type="button"
                        onClick={() => onSelect(r.id)}
                      >
                        <Icon aria-hidden className="shrink-0" size={16} />
                        <span className="min-w-0 flex-1 truncate">
                          {resourceLabel(r, t)}
                        </span>
                        {locked ? (
                          <LockIcon aria-hidden size={14} />
                        ) : (
                          r.done && (
                            <CheckCircle2Icon
                              aria-label={t("done")}
                              className="shrink-0 text-success"
                              role="img"
                              size={16}
                            />
                          )
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** FR-27: P(L) per sub-topic as stored; live updates after each attempt come with adaptation. */
export function MasteryPanel({ course }: { course: CourseDto }) {
  const { t } = useTranslation("courseView");
  const title = (id: string) =>
    course.topics.find((x) => x.id === id)?.title ?? id;

  return (
    <section aria-labelledby="mastery-title" className="flex flex-col gap-3">
      <h2 className="font-semibold" id="mastery-title">
        {t("mastery.title")}
      </h2>
      {course.mastery.length === 0 && (
        <p className="text-small text-default-500">{t("mastery.empty")}</p>
      )}
      {course.mastery.map((m) => (
        <Progress
          key={m.topic}
          showValueLabel
          color={m.probability >= course.targetMastery ? "success" : "warning"}
          label={title(m.topic)}
          size="sm"
          value={Math.round(m.probability * 100)}
        />
      ))}
      <p className="text-tiny text-default-500">
        {t("mastery.target", {
          percent: Math.round(course.targetMastery * 100),
        })}
      </p>
    </section>
  );
}
