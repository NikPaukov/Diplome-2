import {
  button,
  Button,
  Card,
  CardBody,
  Chip,
  Pagination,
  Progress,
  Spinner,
} from "@heroui/react";
import { BookOpenIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import NextLink from "next/link";
import { useEffect, useState } from "react";

import { useUser } from "@/context/user";
import { isCreationStatus } from "@/features/course-creation/stages";
import DefaultLayout from "@/layouts/default";
import { api } from "@/lib/api";
import { loginHref } from "@/lib/auth";
import { withI18n } from "@/lib/i18n";
import { CourseListItem, CourseStatus, Paginated } from "@/types/api";

export const getStaticProps = withI18n("home");

const LIMIT = 12;
const STATUS_COLOR: Partial<
  Record<CourseStatus, "success" | "danger" | "warning">
> = {
  ready: "success",
  failed: "danger",
  generating: "warning",
};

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
    <section className="mx-auto flex max-w-2xl flex-col items-center gap-6 py-8 text-center sm:py-16">
      <h1 className="text-3xl font-bold sm:text-5xl">{t("landing.title")}</h1>
      <p className="text-lg text-default-600">{t("landing.subtitle")}</p>
      <ol className="flex w-full flex-col gap-3 text-left sm:flex-row">
        {steps.map((step, i) => (
          <li
            key={step}
            className="flex-1 rounded-large bg-content1 p-4 shadow-small"
          >
            <span className="mb-1 block text-2xl font-bold text-primary">
              {i + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
      <a
        className={button({ color: "primary", size: "lg" })}
        href={loginHref("/")}
      >
        {t("landing.signIn")}
      </a>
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
    <Button as={NextLink} color="primary" href="/courses/new">
      {t("courses.create")}
    </Button>
  );

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold sm:text-3xl">{t("courses.title")}</h1>
        {data !== null && data !== "error" && data.total > 0 && createButton}
      </div>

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

      {data !== null && data !== "error" && data.total === 0 && (
        <div className="flex flex-col items-center gap-4 rounded-large border-2 border-dashed border-default-200 px-4 py-16 text-center">
          <BookOpenIcon className="text-default-400" size={48} />
          <h2 className="text-xl font-semibold">{t("courses.emptyTitle")}</h2>
          <p className="max-w-md text-default-500">{t("courses.emptyText")}</p>
          {createButton}
        </div>
      )}

      {data !== null && data !== "error" && data.total > 0 && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.items.map((course) => (
              <Card
                key={course.id}
                isPressable
                as={NextLink}
                className="h-full"
                href={`/courses/${course.id}${isCreationStatus(course.status) ? "/create" : ""}`}
              >
                <CardBody className="flex flex-col gap-3">
                  <h2 className="line-clamp-2 text-lg font-semibold">
                    {course.title}
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    <Chip
                      color={STATUS_COLOR[course.status] ?? "default"}
                      size="sm"
                      variant="flat"
                    >
                      {t(`common:courseStatus.${course.status}`)}
                    </Chip>
                    <Chip size="sm" variant="bordered">
                      {t(`common:languages.${course.language}`)}
                    </Chip>
                    {course.copied && (
                      <Chip color="secondary" size="sm" variant="flat">
                        {t("courses.copied")}
                      </Chip>
                    )}
                  </div>
                  {course.status === "ready" && (
                    <Progress
                      showValueLabel
                      className="mt-auto"
                      label={t("courses.progress")}
                      size="sm"
                      value={Math.round(course.progress * 100)}
                    />
                  )}
                </CardBody>
              </Card>
            ))}
          </div>
          {data.total > LIMIT && (
            <Pagination
              className="self-center"
              page={page}
              total={Math.ceil(data.total / LIMIT)}
              onChange={setPage}
            />
          )}
        </>
      )}
    </section>
  );
}
