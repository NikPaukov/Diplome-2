import type {
  AttemptResultDto,
  CourseDto,
  ModuleFinishedDto,
} from "@stezhka/shared";

import { addToast, Button, Progress, Spinner } from "@heroui/react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  MenuIcon,
  XIcon,
} from "lucide-react";
import { i18n, useTranslation } from "next-i18next";
import NextLink from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";

import { MasteryPanel, MasterySummary } from "@/features/adaptation/mastery";
import { OfferPanel } from "@/features/adaptation/offer";
import SharePanel from "@/features/catalog/share-panel";
import { isCreationStatus } from "@/features/course-creation/stages";
import {
  ModuleFinishedNotice,
  ResourceView,
} from "@/features/course-view/resource-view";
import {
  moduleLabel,
  resourceLabel,
  Sidebar,
} from "@/features/course-view/sidebar";
import { GenerationPanel } from "@/features/generation/progress";
import { Regenerate } from "@/features/generation/regenerate";
import DefaultLayout from "@/layouts/default";
import { api, ApiError, toastError } from "@/lib/api";
import { withI18n } from "@/lib/i18n";

export const getServerSideProps = withI18n(
  "courseView",
  "adaptation",
  "codeRunner",
  "catalog",
  "generation",
);

const storageKey = (courseId: string) => `stezhka:course:${courseId}:resource`;

function showError(e: unknown) {
  const key = e instanceof ApiError && `courseView:errors.${e.code}`;

  if (key && i18n?.exists(key))
    addToast({ color: "danger", title: i18n.t(key) });
  else toastError(e);
}

export default function CoursePage() {
  const { t } = useTranslation("courseView");
  const router = useRouter();
  const courseId =
    typeof router.query.courseId === "string" ? router.query.courseId : "";
  const [course, setCourse] = useState<CourseDto | "error">();

  const reload = useCallback(
    () => api<CourseDto>(`/courses/${courseId}`, { toast: false }),
    [courseId],
  );

  useEffect(() => {
    if (!courseId) return;
    setCourse(undefined);
    reload()
      .then(setCourse)
      .catch((e) => {
        if (e.name !== "AbortError") setCourse("error");
      });
  }, [reload]);

  // Courses still in the creation flow belong to its wizard.
  const creating =
    course && course !== "error" && isCreationStatus(course.status);

  useEffect(() => {
    if (creating) router.replace(`/courses/${courseId}/create`);
  }, [creating]);

  return (
    <DefaultLayout
      requireUser
      title={course && course !== "error" ? course.title : undefined}
    >
      {(!course || creating) && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      )}
      {course === "error" && (
        <div className="flex flex-col items-center gap-4 py-16 text-center">
          <p className="text-default-500">{t("loadFailed")}</p>
          <NextLink className="font-medium text-primary underline" href="/">
            {t("notReady.home")}
          </NextLink>
        </div>
      )}
      {course && course !== "error" && !creating && (
        <>
          {course.status === "ready" ? (
            <CourseView
              course={course}
              reload={() => reload().then(setCourse)}
            />
          ) : (
            // generating, or failed / stopped: progress first; a finished first module can be studied meanwhile
            <GenerationState
              course={course}
              reload={() => reload().then(setCourse)}
            />
          )}
        </>
      )}
    </DefaultLayout>
  );
}

function GenerationState({
  course,
  reload,
}: {
  course: CourseDto;
  reload: () => Promise<void>;
}) {
  const panel = <GenerationPanel course={course} onSettled={reload} />;

  return course.modules.some((m) => m.status !== "locked") ? (
    <CourseView course={course} reload={reload} top={panel} />
  ) : (
    <div className="flex flex-col gap-8">
      <CourseHeader course={course} />
      {panel}
    </div>
  );
}

/**
 * Breadcrumb, title and course progress; on phones a button opens the route instead. The share control sits in the
 * same wrapping row; its settings card opens on a line of its own below.
 */
function CourseHeader({
  course,
  menu,
}: {
  course: CourseDto;
  menu?: { open: boolean; toggle: () => void };
}) {
  const { t } = useTranslation(["courseView", "common"]);
  const progress = Math.round(course.progress * 100);
  const main = course.modules.filter((m) => m.kind === "main");
  const here = main.findIndex((m) => m.status === "open");

  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-divider pb-5">
      {menu && (
        <Button
          isIconOnly
          aria-controls="course-contents"
          aria-expanded={menu.open}
          aria-label={t("contents")}
          className="shrink-0 bg-content1 lg:hidden"
          variant="bordered"
          onPress={menu.toggle}
        >
          {menu.open ? (
            <XIcon aria-hidden size={20} />
          ) : (
            <MenuIcon aria-hidden size={20} />
          )}
        </Button>
      )}
      <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-1">
        <nav aria-label={t("breadcrumb")} className="hidden lg:block">
          <ol className="flex items-center gap-3 text-[0.9375rem] text-default-500">
            <li>
              <NextLink
                className="hover:text-foreground hover:underline"
                href="/"
              >
                {t("common:nav.myCourses")}
              </NextLink>
            </li>
            <li aria-hidden>/</li>
          </ol>
        </nav>
        <h1 className="break-words text-[1.25rem] leading-tight lg:text-[1.75rem]">
          {course.title}
        </h1>
        <p className="text-tiny text-default-500 lg:hidden">
          {here >= 0
            ? t("position", {
                n: here + 1,
                total: main.length,
                percent: progress,
              })
            : t("progressValue", { percent: progress })}
        </p>
      </div>
      <div className="hidden items-center gap-3.5 text-small text-default-500 lg:flex">
        <span>{t("progressValue", { percent: progress })}</span>
        <Progress
          aria-label={t("progress")}
          className="w-36"
          classNames={{ track: "h-1.5 bg-track", indicator: "bg-primary" }}
          size="sm"
          value={progress}
        />
      </div>
      {course.status === "ready" && <SharePanel courseId={course.id} />}
    </header>
  );
}

function CourseView({
  course,
  reload,
  top,
}: {
  course: CourseDto;
  reload: () => Promise<void>;
  /** Shown under the header: the generation progress while the rest of the course is still being written. */
  top?: React.ReactNode;
}) {
  const { t } = useTranslation(["courseView", "common"]);
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string>();
  const [finished, setFinished] = useState<ModuleFinishedDto>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [marking, setMarking] = useState(false);
  const contentRef = useRef<HTMLElement>(null);

  // The notice sits above the task, which may be scrolled far down (code results).
  useEffect(() => {
    if (finished) contentRef.current?.scrollIntoView({ block: "start" });
  }, [finished]);

  const available = course.modules
    .filter((m) => m.status !== "locked")
    .flatMap((m) => m.resources.map((r) => ({ module: m, resource: r })));
  const current = available.find((x) => x.resource.id === selectedId);
  const index = current ? available.indexOf(current) : -1;

  // Position: ?r= in the URL, else the last one viewed here, else the first unfinished resource of an open module.
  useEffect(() => {
    let stored: string | null = null;

    try {
      stored = localStorage.getItem(storageKey(course.id));
    } catch {
      // storage blocked: fall through to the default
    }
    const wanted = [router.query.r, stored].find(
      (id) =>
        typeof id === "string" && available.some((x) => x.resource.id === id),
    );
    const firstOpen =
      available.find((x) => x.module.status === "open" && !x.resource.done) ??
      available.find((x) => x.module.status === "open") ??
      available[0];

    setSelectedId((wanted as string) ?? firstOpen?.resource.id);
  }, [course.id]);

  const select = (id: string) => {
    setSelectedId(id);
    setMenuOpen(false);
    try {
      localStorage.setItem(storageKey(course.id), id);
    } catch {
      // the URL still carries the position
    }
    router.replace(
      { pathname: router.pathname, query: { courseId: course.id, r: id } },
      undefined,
      { shallow: true, scroll: false },
    );
    contentRef.current?.scrollIntoView({ block: "start" });
    contentRef.current?.focus({ preventScroll: true });
  };

  const submit = async (body: unknown) => {
    if (!current) throw new Error("No resource selected");
    try {
      const result = await api<AttemptResultDto>(
        `/courses/${course.id}/resources/${current.resource.id}/attempts`,
        { method: "POST", body, toast: false },
      );

      if (result.moduleFinished) setFinished(result.moduleFinished);
      await reload();

      return result.attempt;
    } catch (e) {
      showError(e);
      throw e;
    }
  };

  const lecture = current?.resource.type === "lecture";
  const unread = lecture && !current.resource.done;
  // One primary action per view: after a lecture is read or a question answered, "next" takes over.
  // A pending offer is the most prominent thing on the page, so "next" stays secondary then.
  const nextIsPrimary =
    !course.offer &&
    !!current?.resource.done &&
    (lecture || current.resource.type === "mcq");
  const studied = current ? current.module.objectives.map((o) => o.topic) : [];

  return (
    <div className="flex flex-col gap-8">
      <CourseHeader
        course={course}
        menu={{ open: menuOpen, toggle: () => setMenuOpen(!menuOpen) }}
      />

      {top}
      <OfferPanel course={course} onChanged={reload} />

      <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:gap-10">
        <aside
          className={`${menuOpen ? "flex" : "hidden"} flex-col gap-7 lg:sticky lg:top-6 lg:flex lg:max-h-[calc(100vh-3rem)] lg:w-80 lg:shrink-0 lg:overflow-y-auto lg:p-1`}
          id="course-contents"
        >
          <Sidebar course={course} selectedId={selectedId} onSelect={select} />
          <MasteryPanel course={course} onChanged={reload} />
        </aside>

        <section
          ref={contentRef}
          aria-label={current ? resourceLabel(current.resource, t) : undefined}
          className="flex min-w-0 flex-1 scroll-mt-6 flex-col gap-7 outline-none"
          tabIndex={-1}
        >
          {/* A pending offer already shows the topics that matter, with the same bars. */}
          {!menuOpen &&
            course.offer?.kind !== "reinforce" &&
            course.offer?.kind !== "skip" && (
              <MasterySummary course={course} topics={studied} />
            )}
          {finished && (
            <ModuleFinishedNotice
              course={course}
              result={finished}
              onDismiss={() => setFinished(undefined)}
              onGo={(moduleId) => {
                const first = course.modules.find((m) => m.id === moduleId)
                  ?.resources[0];

                setFinished(undefined);
                if (first) select(first.id);
              }}
            />
          )}
          {current && (
            <>
              <ResourceView
                key={`${current.resource.id}:${current.resource.version}`}
                course={course}
                eyebrow={
                  lecture
                    ? `${t("types.lecture")} · ${moduleLabel(course, current.module, t)}`
                    : `${moduleLabel(course, current.module, t)} · ${current.module.title}`
                }
                resource={current.resource}
                submit={submit}
              />
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                {course.status === "ready" && (
                  <Regenerate
                    key={current.resource.id}
                    courseId={course.id}
                    resource={current.resource}
                    onDone={reload}
                  />
                )}
                <nav
                  aria-label={t("pager")}
                  className="ml-auto flex flex-wrap items-center justify-end gap-2"
                >
                  {lecture && current.resource.done && (
                    <span className="mr-2 inline-flex items-center gap-1.5 text-small font-medium text-primary">
                      <CheckIcon aria-hidden size={16} />
                      {t("lecture.read")}
                    </span>
                  )}
                  <Button
                    isIconOnly
                    aria-label={t("prev")}
                    className="bg-content1"
                    isDisabled={index <= 0}
                    title={t("prev")}
                    variant="bordered"
                    onPress={() => select(available[index - 1].resource.id)}
                  >
                    <ArrowLeftIcon aria-hidden size={18} />
                  </Button>
                  {unread && (
                    <Button
                      className="h-12 px-5 font-semibold"
                      color="primary"
                      isLoading={marking}
                      onPress={() => {
                        setMarking(true);
                        submit({ read: true })
                          .catch(() => {})
                          .finally(() => setMarking(false));
                      }}
                    >
                      {t("lecture.markRead")}
                    </Button>
                  )}
                  <Button
                    className={
                      nextIsPrimary ? "h-12 px-5 font-semibold" : "bg-content1"
                    }
                    color={nextIsPrimary ? "primary" : "default"}
                    endContent={<ArrowRightIcon aria-hidden size={18} />}
                    isDisabled={index >= available.length - 1}
                    variant={nextIsPrimary ? "solid" : "bordered"}
                    onPress={() => select(available[index + 1].resource.id)}
                  >
                    {t("next")}
                  </Button>
                </nav>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
