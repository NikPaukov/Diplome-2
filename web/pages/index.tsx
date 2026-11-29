import { button, Button, Pagination, Spinner } from "@heroui/react";
import { ArrowRightIcon, BookOpenIcon, PlusIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import NextLink from "next/link";
import { useEffect, useState } from "react";

import { Eyebrow } from "@/components/eyebrow";
import { PageHeader } from "@/components/page-header";
import { Trail, TrailStep } from "@/components/trail";
import { useUser } from "@/context/user";
import { isCreationStatus } from "@/features/course-creation/stages";
import DefaultLayout from "@/layouts/default";
import { api } from "@/lib/api";
import { loginHref } from "@/lib/auth";
import { withI18n } from "@/lib/i18n";
import { CourseListItem, Paginated } from "@/types/api";

export const getStaticProps = withI18n("home");

const LIMIT = 12;
const pct = (v: number) => Math.round(v * 100);
const courseHref = (course: CourseListItem) =>
  `/courses/${course.id}${isCreationStatus(course.status) ? "/create" : ""}`;

/** Modules as trail steps: finished or skipped ones are behind, the first open one is the current. */
function routeSteps(route: CourseListItem["route"]): TrailStep[] {
  const current = route.findIndex((m) => m.status === "open");

  return route.map((m, i) => ({
    key: String(i),
    label: m.title,
    state:
      m.status === "completed" || m.status === "skipped"
        ? "done"
        : i === current
          ? "current"
          : "ahead",
  }));
}

export default function HomePage() {
  const { user, loading } = useUser();

  return (
    <DefaultLayout>
      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      ) : user ? (
        <MyCourses />
      ) : (
        <Landing />
      )}
    </DefaultLayout>
  );
}

function Landing() {
  const { t } = useTranslation("home");
  const steps = t("landing.steps", { returnObjects: true }) as string[];

  return (
    <section className="flex flex-col gap-12 py-2 sm:py-10">
      <div className="flex max-w-3xl flex-col items-start gap-5">
        <h1 className="text-[2.5rem] leading-[1.05] tracking-[-0.02em] sm:text-[3.5rem]">
          {t("landing.title")}
        </h1>
        <p className="max-w-prose text-lg text-default-500">
          {t("landing.subtitle")}
        </p>
        <a
          className={button({
            color: "primary",
            className: "mt-2 h-12 px-6 text-medium font-semibold",
          })}
          href={loginHref("/")}
        >
          {t("landing.signIn")}
        </a>
      </div>
      <ol className="grid gap-4 sm:grid-cols-3">
        {steps.map((step, i) => (
          <li key={step} className="surface flex flex-col gap-3 p-6">
            <span className="font-mono text-[0.9375rem] font-medium text-default-500">
              {String(i + 1).padStart(2, "0")}
            </span>
            {step}
          </li>
        ))}
      </ol>
    </section>
  );
}

function MyCourses() {
  const { t } = useTranslation(["home", "common"]);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<CourseListItem> | "error" | null>(
    null,
  );

  useEffect(() => {
    const abort = new AbortController();

    api<Paginated<CourseListItem>>(`/courses?page=${page}&limit=${LIMIT}`, {
      signal: abort.signal,
    })
      .then(setData)
      .catch((e) => e.name !== "AbortError" && setData("error"));

    return () => abort.abort();
  }, [page]);

  const createButton = (
    <Button
      as={NextLink}
      className="h-12 px-5 text-medium font-semibold"
      color="primary"
      href="/courses/new"
      startContent={<PlusIcon aria-hidden size={18} strokeWidth={2.2} />}
    >
      {t("courses.create")}
    </Button>
  );
  const loaded = data !== null && data !== "error";
  // The list has no activity dates: the newest ready course that is not finished stands in for "the one in progress".
  const featured =
    loaded && page === 1
      ? (data.items.find((c) => c.status === "ready" && c.progress < 1) ??
        data.items.find((c) => c.status === "ready"))
      : undefined;
  const others = loaded ? data.items.filter((c) => c !== featured) : [];

  return (
    <section className="flex flex-col gap-10">
      <PageHeader
        action={loaded && data.total > 0 ? createButton : undefined}
        lede={loaded && data.total > 0 ? t("courses.lede") : undefined}
        title={t("courses.title")}
      />

      {data === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      )}

      {data === "error" && (
        <p className="py-16 text-center text-default-500">
          {t("courses.loadFailed")}
        </p>
      )}

      {loaded && data.total === 0 && (
        <div className="flex flex-col items-center gap-4 rounded-large border border-dashed border-default-300 px-4 py-16 text-center">
          <BookOpenIcon aria-hidden className="text-default-400" size={40} />
          <h2 className="text-xl">{t("courses.emptyTitle")}</h2>
          <p className="max-w-md text-default-500">{t("courses.emptyText")}</p>
          {createButton}
        </div>
      )}

      {featured && <FeaturedCourse course={featured} />}

      {others.length > 0 && (
        <section className="flex flex-col gap-4">
          {featured && <h2 className="text-xl">{t("courses.others")}</h2>}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {others.map((course) => (
              <CourseCard
                key={course.id}
                course={course}
                heading={featured ? "h3" : "h2"}
              />
            ))}
          </div>
        </section>
      )}

      {loaded && data.total > LIMIT && (
        <Pagination
          className="self-center"
          page={page}
          total={Math.ceil(data.total / LIMIT)}
          onChange={setPage}
        />
      )}
    </section>
  );
}

function FeaturedCourse({ course }: { course: CourseListItem }) {
  const { t } = useTranslation(["home", "common"]);
  const steps = routeSteps(course.route);
  const current = steps.findIndex((s) => s.state === "current");

  return (
    <section
      aria-labelledby={`featured-${course.id}`}
      className="surface flex flex-col gap-7 rounded-2xl p-5 sm:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
          <Eyebrow>
            {current >= 0
              ? t("courses.youAreHere", {
                  n: current + 1,
                  total: steps.length,
                })
              : t("courses.routeDone")}
          </Eyebrow>
          <h2
            className="break-words text-[1.625rem] leading-[1.15] sm:text-[1.875rem]"
            id={`featured-${course.id}`}
          >
            {course.title}
          </h2>
          {current >= 0 && (
            <p className="text-default-500">
              {t("courses.next", { title: course.route[current].title })}
            </p>
          )}
        </div>
        <NextLink
          className="inline-flex min-h-12 items-center gap-2.5 rounded-medium bg-foreground px-5 font-semibold text-background hover:bg-default-800"
          href={courseHref(course)}
        >
          {t("courses.continue")}
          <ArrowRightIcon aria-hidden size={18} strokeWidth={2.2} />
        </NextLink>
      </div>

      {steps.length > 0 && (
        <Trail
          label={t("courses.routeLabel", { title: course.title })}
          steps={steps}
        />
      )}

      <p className="flex flex-wrap gap-x-8 gap-y-2 border-t border-divider pt-5 text-[0.9375rem] text-default-500">
        <span>{t("courses.progressValue", { n: pct(course.progress) })}</span>
        <span>{t("courses.target", { n: pct(course.targetMastery) })}</span>
        <span>{t("courses.topics", { count: course.topics.length })}</span>
        <span>{t(`common:languages.${course.language}`)}</span>
      </p>
    </section>
  );
}

const EYEBROW_COLOR: Partial<Record<CourseListItem["status"], string>> = {
  approved: "text-primary",
  generating: "text-blaze-text",
  failed: "text-danger-600",
};

function CourseCard({
  course,
  heading: Heading,
}: {
  course: CourseListItem;
  heading: "h2" | "h3";
}) {
  const { t } = useTranslation(["home", "common"]);
  const status = t(`common:courseStatus.${course.status}`);
  const done = routeSteps(course.route).filter(
    (s) => s.state === "done",
  ).length;

  return (
    <NextLink
      className="surface flex h-full flex-col gap-3.5 p-6 text-foreground transition-colors hover:border-default-400"
      href={courseHref(course)}
    >
      <Eyebrow className={EYEBROW_COLOR[course.status] ?? "text-default-500"}>
        {course.status === "ready"
          ? [
              course.copied && t("courses.copied"),
              t("courses.modulesDone", { done, total: course.route.length }),
            ]
              .filter(Boolean)
              .join(" · ")
          : isCreationStatus(course.status) && course.status !== "approved"
            ? t("courses.creating", { stage: status })
            : status}
      </Eyebrow>
      <Heading className="break-words text-xl leading-tight">
        {course.title}
      </Heading>
      {course.status === "ready" && (
        <span aria-hidden className="block h-1.5 rounded-full bg-track">
          <span
            className="block h-1.5 rounded-full bg-primary"
            style={{ width: `${pct(course.progress)}%` }}
          />
        </span>
      )}
      <span className="text-[0.9375rem] text-default-500">
        {course.status === "ready"
          ? t("courses.progressValue", { n: pct(course.progress) })
          : course.status === "approved"
            ? t("courses.approvedText", { count: course.route.length })
            : course.status === "generating"
              ? t("courses.generatingText")
              : course.status === "failed"
                ? t("courses.failedText")
                : t("courses.creationText")}
      </span>
      <span className="mt-auto flex flex-wrap items-center justify-between gap-2 text-small text-default-500">
        {t(`common:languages.${course.language}`)}
        {course.status === "approved" && (
          <span className="font-semibold text-primary">
            {t("courses.generateCta")} →
          </span>
        )}
      </span>
    </NextLink>
  );
}
