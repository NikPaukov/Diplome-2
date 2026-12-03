import type { CourseDto, ModuleDto, ResourceDto } from "@stezhka/shared";
import type { TFunction } from "i18next";

import { Progress } from "@heroui/react";
import {
  BookOpenIcon,
  CheckCircle2Icon,
  ClipboardListIcon,
  ClockIcon,
  CodeIcon,
  ListChecksIcon,
  PenLineIcon,
} from "lucide-react";
import { useTranslation } from "next-i18next";

import { Trail, TrailState } from "@/components/trail";

const ICONS = {
  lecture: BookOpenIcon,
  mcq: ListChecksIcon,
  open: PenLineIcon,
  practice: ClipboardListIcon,
  code: CodeIcon,
};

const ROUTE_STATE: Record<ModuleDto["status"], TrailState> = {
  completed: "done",
  skipped: "skipped",
  open: "current",
  locked: "ahead",
};

/** A lecture is named by its first heading; tasks by their type. */
export function resourceLabel(r: ResourceDto, t: (key: string) => string) {
  const heading =
    r.type === "lecture" && /^#{1,6}\s+(.+)$/m.exec(r.content.markdown)?.[1];

  return heading ? heading.replace(/[*_`]/g, "") : t(`types.${r.type}`);
}

/** "Module n" counts main modules only; an additional (remediation) module has no number of its own. */
export function moduleLabel(
  course: CourseDto,
  module: ModuleDto,
  t: TFunction<"courseView">,
) {
  if (module.kind === "remediation") return t("remediation");
  const main = course.modules.filter((m) => m.kind === "main");

  return t("moduleN", { n: main.indexOf(module) + 1 });
}

/**
 * The course route: modules as a vertical trail. The module of the selected resource is expanded into its resources;
 * any other module that is not locked opens at its first unfinished resource.
 */
export function Sidebar({
  course,
  selectedId,
  onSelect,
}: {
  course: CourseDto;
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation(["courseView", "common"]);
  const expanded = course.modules.find((m) =>
    m.resources.some((r) => r.id === selectedId),
  );

  return (
    <nav aria-label={t("contents")}>
      <Trail
        vertical
        label={t("contents")}
        steps={course.modules.map((m) => {
          const state = ROUTE_STATE[m.status];
          const open = m === expanded;
          const first = m.resources.find((r) => !r.done) ?? m.resources[0];

          return {
            key: m.id,
            state,
            eyebrow: (
              <>
                {moduleLabel(course, m, t)}
                {state !== "ahead" && (
                  <span aria-hidden> · {t(`common:trail.${state}`)}</span>
                )}
              </>
            ),
            label:
              open || state === "ahead" || !first ? (
                <span
                  className={
                    open ? "font-heading text-large font-semibold" : ""
                  }
                  title={state === "ahead" ? t("lockedHint") : undefined}
                >
                  {m.title}
                </span>
              ) : (
                // The whole step (eyebrow included) is the hit area; the focus ring stays on the title.
                <button
                  className="text-left after:absolute after:inset-0 after:content-[''] hover:text-primary"
                  type="button"
                  onClick={() => onSelect(first.id)}
                >
                  {m.title}
                </button>
              ),
            children: open && (
              <div className="mt-2 flex flex-col gap-2">
                <Progress
                  aria-label={t("moduleProgress", { title: m.title })}
                  classNames={{
                    track: "h-1 bg-track",
                    indicator: "bg-primary",
                  }}
                  size="sm"
                  value={Math.round(m.progress * 100)}
                />
                <ul className="flex flex-col gap-0.5">
                  {m.resources.map((r) => (
                    <li key={r.id}>
                      <ResourceRow
                        current={r.id === selectedId}
                        resource={r}
                        onSelect={onSelect}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ),
          };
        })}
      />
    </nav>
  );
}

function ResourceRow({
  resource: r,
  current,
  onSelect,
}: {
  resource: ResourceDto;
  current: boolean;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation("courseView");
  const Icon = ICONS[r.type];

  return (
    <button
      aria-current={current ? "page" : undefined}
      className={`flex min-h-11 w-full items-center gap-2.5 rounded-small border px-3 py-2 text-left text-[0.9375rem] leading-snug transition-colors ${current ? "border-divider bg-content1 font-semibold" : "border-transparent hover:bg-content2"}`}
      type="button"
      onClick={() => onSelect(r.id)}
    >
      <Icon
        aria-hidden
        className={`shrink-0 ${current ? "text-primary" : "text-default-500"}`}
        size={18}
      />
      <span className="min-w-0 flex-1 break-words">{resourceLabel(r, t)}</span>
      {r.attempt?.status === "pending" ? (
        <ClockIcon
          aria-label={t("history.pending")}
          className="shrink-0 text-blaze-text"
          role="img"
          size={16}
        />
      ) : (
        r.done && (
          <CheckCircle2Icon
            aria-label={t("done")}
            className="shrink-0 text-primary"
            role="img"
            size={16}
          />
        )
      )}
    </button>
  );
}
