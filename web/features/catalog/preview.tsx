import type { CoursePreviewDto, JoinResultDto, Level } from "@stezhka/shared";

import {
  addToast,
  button,
  Button,
  Chip,
  Radio,
  RadioGroup,
  Slider,
  Spinner,
} from "@heroui/react";
import { i18n, useTranslation } from "next-i18next";
import Head from "next/head";
import NextLink from "next/link";
import { useRouter } from "next/router";
import { useState } from "react";

import { Eyebrow } from "@/components/eyebrow";
import { radio } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { useUser } from "@/context/user";
import DefaultLayout from "@/layouts/default";
import { api, ApiError, BASE_URL, toastError } from "@/lib/api";
import { loginHref } from "@/lib/auth";

/** Guest GET for getServerSideProps: the parsed body, or null on 404. */
export async function fetchPublic<T>(path: string): Promise<T | null> {
  const res = await fetch(`${BASE_URL}/api${path}`);

  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${path} failed with ${res.status}`);

  return res.json();
}

export function showCatalogError(e: unknown) {
  const key = e instanceof ApiError && `catalog:errors.${e.code}`;

  if (key && i18n?.exists(key))
    addToast({ color: "danger", title: i18n.t(key) });
  else toastError(e);
}

/**
 * Preview page body (UC-14): description, programme and the join form. `joinPath` is the API path to POST to.
 * Everything here is in the server-rendered HTML; only the join form depends on the signed-in user.
 */
export function PreviewPage({
  preview,
  joinPath,
  shared,
}: {
  preview: CoursePreviewDto | null;
  joinPath: string;
  shared?: boolean;
}) {
  const { t } = useTranslation("catalog");

  if (!preview)
    return (
      <DefaultLayout title={t("title")}>
        {shared && (
          <Head>
            <meta content="noindex" name="robots" />
          </Head>
        )}
        <div className="flex flex-col items-center gap-4 py-16 text-center">
          <p className="max-w-md text-default-500">{t("preview.notFound")}</p>
          <NextLink
            className={button({
              variant: "bordered",
              className: "bg-content1",
            })}
            href="/catalog"
          >
            {t("preview.toCatalog")}
          </NextLink>
        </div>
      </DefaultLayout>
    );

  const modules = t("modules", { count: preview.moduleCount });

  return (
    <DefaultLayout title={preview.title}>
      <Head>
        <meta
          content={t("preview.metaDescription", {
            level: t(`levels.${preview.level}`),
            modules,
            topics: preview.topics.join(", "),
          })}
          name="description"
        />
        {/* Link-shared courses are unlisted. */}
        {shared && <meta content="noindex" name="robots" />}
      </Head>
      <div className="flex flex-col gap-10 lg:flex-row lg:items-start">
        <article className="flex min-w-0 flex-1 flex-col gap-8">
          <PageHeader
            eyebrow={<CourseChips preview={preview} shared={shared} />}
            title={preview.title}
          />
          {preview.topics.length > 0 && (
            <section>
              <h2 className="mb-3 text-xl">{t("preview.topics")}</h2>
              <ul className="flex flex-wrap gap-2">
                {preview.topics.map((topic) => (
                  <li key={topic}>
                    <Chip variant="flat">{topic}</Chip>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h2 className="mb-3 text-xl">{t("preview.programme")}</h2>
            <ol className="flex flex-col gap-3">
              {preview.modules.map((m, i) => (
                <li key={i} className="surface flex flex-col gap-1.5 p-5">
                  <Eyebrow>{t("preview.moduleN", { n: i + 1 })}</Eyebrow>
                  <h3 className="break-words text-[1.1875rem] leading-snug">
                    {m.title}
                  </h3>
                  {m.objectives.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-[0.9375rem] text-default-700">
                      {m.objectives.map((o) => (
                        <li key={o} className="mt-1 break-words">
                          {o}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </article>
        <aside className="lg:sticky lg:top-20 lg:w-80 lg:shrink-0">
          <JoinPanel joinPath={joinPath} level={preview.level} />
        </aside>
      </div>
    </DefaultLayout>
  );
}

export function CourseChips({
  preview,
  shared,
}: {
  preview: Pick<CoursePreviewDto, "language" | "level" | "moduleCount">;
  shared?: boolean;
}) {
  const { t } = useTranslation(["catalog", "common"]);

  return (
    <Eyebrow>
      {shared && (
        <span className="text-primary">{t("preview.sharedBadge")} · </span>
      )}
      {[
        t(`levels.${preview.level}`),
        t(`common:languages.${preview.language}`),
        t("modules", { count: preview.moduleCount }),
      ].join(" · ")}
    </Eyebrow>
  );
}

function JoinPanel({ joinPath, level }: { joinPath: string; level: Level }) {
  const { t } = useTranslation("catalog");
  const { user, loading } = useUser();
  const router = useRouter();
  const [values, setValues] = useState({ level, targetMastery: 0.8 });
  const [busy, setBusy] = useState(false);

  const join = async () => {
    setBusy(true);
    try {
      const result = await api<JoinResultDto>(joinPath, {
        method: "POST",
        body: values,
        toast: false,
      });

      if (result.existing)
        addToast({ color: "primary", title: t("join.existing") });
      await router.push(`/courses/${result.courseId}`);
    } catch (e) {
      showCatalogError(e);
      setBusy(false);
    }
  };

  return (
    <section className="surface flex flex-col gap-4 p-5 sm:p-6">
      <h2 className="text-xl">{t("join.title")}</h2>
      <p className="text-small text-default-500">{t("join.hint")}</p>
      {loading ? (
        <Spinner className="self-center" />
      ) : !user ? (
        // Login is a full-page redirect; the guard brings the learner back here.
        <a
          className={button({ color: "primary", className: "font-semibold" })}
          href={loginHref(router.asPath)}
        >
          {t("join.signIn")}
        </a>
      ) : (
        <>
          <RadioGroup
            label={t("join.level")}
            value={values.level}
            onValueChange={(v) => setValues({ ...values, level: v as Level })}
          >
            {(["beginner", "intermediate", "advanced"] as const).map((l) => (
              <Radio key={l} classNames={radio} value={l}>
                {t(`levels.${l}`)}
              </Radio>
            ))}
          </RadioGroup>
          <Slider
            formatOptions={{ style: "percent" }}
            label={t("join.target")}
            maxValue={0.95}
            minValue={0.5}
            step={0.05}
            value={values.targetMastery}
            onChange={(v) =>
              setValues({
                ...values,
                targetMastery: Math.round((v as number) * 100) / 100,
              })
            }
          />
          <Button
            className="h-12 text-medium font-semibold"
            color="primary"
            isLoading={busy}
            onPress={join}
          >
            {t("join.submit")}
          </Button>
        </>
      )}
    </section>
  );
}
