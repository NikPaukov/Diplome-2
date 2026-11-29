import type { CatalogItemDto, Page } from "@stezhka/shared";
import type { GetServerSideProps } from "next";

import { button, Button, Card, CardBody, Input } from "@heroui/react";
import { SearchIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import Head from "next/head";
import NextLink from "next/link";

import { CourseChips, fetchPublic } from "@/features/catalog/preview";
import DefaultLayout from "@/layouts/default";
import { withI18n } from "@/lib/i18n";

const LIMIT = 12;
const LANGUAGES = ["uk", "en"];
const LEVELS = ["beginner", "intermediate", "advanced"];

type Filters = { q: string; language: string; level: string };
type Props = { data: Page<CatalogItemDto>; filters: Filters };

// Server-rendered (thesis 3.3.3); the search form is a plain GET form, so it works before hydration too.
export const getServerSideProps: GetServerSideProps<Props> = async (ctx) => {
  const one = (v: unknown) => (typeof v === "string" ? v : "");
  const pick = (v: unknown, allowed: string[]) =>
    allowed.includes(one(v)) ? one(v) : "";
  const filters = {
    q: one(ctx.query.q).trim().slice(0, 100),
    language: pick(ctx.query.language, LANGUAGES),
    level: pick(ctx.query.level, LEVELS),
  };
  const page = Math.max(1, Math.floor(Number(ctx.query.page)) || 1);
  const params = new URLSearchParams({
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
    page: String(page),
    limit: String(LIMIT),
  });
  const data = (await fetchPublic<Page<CatalogItemDto>>(`/catalog?${params}`))!;

  return {
    props: { ...(await withI18n("catalog")(ctx)).props, data, filters },
  };
};

const SELECT =
  "h-10 rounded-medium bg-default-100 px-3 text-small outline-none hover:bg-default-200 focus-visible:ring-2 focus-visible:ring-focus";

export default function CatalogPage({ data, filters }: Props) {
  const { t } = useTranslation(["catalog", "common"]);
  const pages = Math.ceil(data.total / LIMIT);
  const filtered = Object.values(filters).some(Boolean);
  const pageHref = (page: number) => ({
    pathname: "/catalog",
    query: {
      ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
      page,
    },
  });

  return (
    <DefaultLayout title={t("title")}>
      <Head>
        <meta content={t("description")} name="description" />
      </Head>
      <section className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold sm:text-3xl">{t("title")}</h1>
          <p className="text-default-500">{t("description")}</p>
        </header>

        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          method="get"
          role="search"
        >
          <Input
            className="sm:flex-1"
            defaultValue={filters.q}
            label={t("search.label")}
            labelPlacement="outside"
            maxLength={100}
            name="q"
            placeholder={t("search.placeholder")}
            startContent={
              <SearchIcon aria-hidden className="text-default-400" size={16} />
            }
            type="search"
          />
          <div className="flex gap-3">
            <label className="flex flex-1 flex-col gap-1 text-small">
              {t("search.language")}
              <select
                className={SELECT}
                defaultValue={filters.language}
                name="language"
              >
                <option value="">{t("search.any")}</option>
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {t(`common:languages.${l}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-1 flex-col gap-1 text-small">
              {t("search.level")}
              <select
                className={SELECT}
                defaultValue={filters.level}
                name="level"
              >
                <option value="">{t("search.any")}</option>
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {t(`levels.${l}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex gap-2">
            <Button
              className="flex-1 sm:flex-none"
              color="primary"
              type="submit"
            >
              {t("search.submit")}
            </Button>
            {filtered && (
              <NextLink
                className={button({ variant: "flat", className: "flex-1" })}
                href="/catalog"
              >
                {t("search.reset")}
              </NextLink>
            )}
          </div>
        </form>

        {data.total === 0 ? (
          <p className="rounded-large border-2 border-dashed border-default-200 px-4 py-16 text-center text-default-500">
            {t(filtered ? "noResults" : "empty")}
          </p>
        ) : (
          <>
            {filtered && (
              <p className="text-small text-default-500" role="status">
                {t("results", { count: data.total })}
              </p>
            )}
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data.items.map((course) => (
                <li key={course.id}>
                  <Card
                    isPressable
                    as={NextLink}
                    className="h-full w-full"
                    href={`/catalog/${course.id}`}
                  >
                    <CardBody className="flex flex-col gap-3">
                      <h2 className="line-clamp-2 break-words text-lg font-semibold">
                        {course.title}
                      </h2>
                      <CourseChips preview={course} />
                      {course.topics.length > 0 && (
                        <p className="line-clamp-2 text-small text-default-500">
                          {course.topics.join(" · ")}
                        </p>
                      )}
                    </CardBody>
                  </Card>
                </li>
              ))}
            </ul>
          </>
        )}

        {pages > 1 && (
          <nav className="flex items-center justify-between gap-3">
            {data.page > 1 ? (
              <NextLink
                className={button({ variant: "flat" })}
                href={pageHref(data.page - 1)}
                rel="prev"
              >
                {t("prev")}
              </NextLink>
            ) : (
              <span />
            )}
            <span className="text-small text-default-500">
              {t("page", { page: data.page, pages })}
            </span>
            {data.page < pages ? (
              <NextLink
                className={button({ variant: "flat" })}
                href={pageHref(data.page + 1)}
                rel="next"
              >
                {t("next")}
              </NextLink>
            ) : (
              <span />
            )}
          </nav>
        )}
      </section>
    </DefaultLayout>
  );
}
