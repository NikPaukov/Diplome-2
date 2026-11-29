import type {
  AttemptResultDto,
  CourseDto,
  ModuleFinishedDto,
} from "@stezhka/shared";

import { addToast, Button, Progress, Spinner } from "@heroui/react";
import { ChevronDownIcon } from "lucide-react";
import { i18n, useTranslation } from "next-i18next";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";

import { ExplainDifferently } from "@/features/adaptation/explain";
import { MasteryPanel } from "@/features/adaptation/mastery";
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
        <p className="py-16 text-center text-default-500">{t("loadFailed")}</p>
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
            <div className="flex flex-col gap-8">
              {course.modules.every((m) => m.status === "locked") && (
                <h1 className="text-2xl font-bold sm:text-3xl">
                  {course.title}
                </h1>
              )}
              <GenerationPanel
                course={course}
                onSettled={() => reload().then(setCourse)}
              />
              {course.modules.some((m) => m.status !== "locked") && (
                <CourseView
                  course={course}
                  reload={() => reload().then(setCourse)}
                />
              )}
            </div>
          )}
        </>
      )}
    </DefaultLayout>
  );
}

function CourseView({
  course,
  reload,
}: {
  course: CourseDto;
  reload: () => Promise<void>;
}) {
  const { t } = useTranslation("courseView");
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string>();
  const [finished, setFinished] = useState<ModuleFinishedDto>();
  const [menuOpen, setMenuOpen] = useState(false);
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

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold sm:text-3xl">{course.title}</h1>
        <Progress
          showValueLabel
          label={t("progress")}
          size="sm"
          value={Math.round(course.progress * 100)}
        />
        {course.status === "ready" && <SharePanel courseId={course.id} />}
      </header>

      <OfferPanel course={course} onChanged={reload} />

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <aside className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:w-72 lg:shrink-0 lg:overflow-y-auto lg:pr-1">
          <Button
            fullWidth
            aria-controls="course-contents"
            aria-expanded={menuOpen}
            className="justify-between lg:hidden"
            endContent={
              <ChevronDownIcon
                aria-hidden
                className={menuOpen ? "rotate-180" : ""}
                size={18}
              />
            }
            variant="flat"
            onPress={() => setMenuOpen(!menuOpen)}
          >
            {t("contents")}
            {current && (
              <span className="min-w-0 flex-1 truncate text-left text-default-500">
                · {resourceLabel(current.resource, t)}
              </span>
            )}
          </Button>
          <div
            className={`${menuOpen ? "mt-4" : "hidden"} flex flex-col gap-8 lg:mt-0 lg:flex`}
            id="course-contents"
          >
            <Sidebar
              course={course}
              selectedId={selectedId}
              onSelect={select}
            />
            <MasteryPanel course={course} onChanged={reload} />
          </div>
        </aside>

        <section
          ref={contentRef}
          aria-label={current ? resourceLabel(current.resource, t) : undefined}
          className="flex min-w-0 flex-1 scroll-mt-20 flex-col gap-6 outline-none"
          tabIndex={-1}
        >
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
              <div>
                <p className="text-small text-default-500">
                  {moduleLabel(course, current.module, t)}
                  {" · "}
                  {current.module.title}
                </p>
                <h2 className="text-xl font-semibold">
                  {t(`types.${current.resource.type}`)}
                </h2>
              </div>
              <ResourceView
                key={`${current.resource.id}:${current.resource.version}`}
                course={course}
                resource={current.resource}
                submit={submit}
              />
              {current.resource.type === "lecture" && (
                <ExplainDifferently
                  key={`explain:${current.resource.id}:${current.resource.version}`}
                  courseId={course.id}
                  resource={current.resource}
                />
              )}
              {course.status === "ready" && (
                <Regenerate
                  key={current.resource.id}
                  courseId={course.id}
                  resource={current.resource}
                  onDone={reload}
                />
              )}
              <nav className="flex justify-between gap-3 border-t-1 border-default-200 pt-4">
                <Button
                  isDisabled={index <= 0}
                  variant="flat"
                  onPress={() => select(available[index - 1].resource.id)}
                >
                  {t("prev")}
                </Button>
                <Button
                  isDisabled={index >= available.length - 1}
                  variant="flat"
                  onPress={() => select(available[index + 1].resource.id)}
                >
                  {t("next")}
                </Button>
              </nav>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
