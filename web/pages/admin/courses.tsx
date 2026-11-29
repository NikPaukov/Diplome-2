import type { AdminCourseDto, Page } from "@stezhka/shared";

import { addToast, Button, Chip, Input } from "@heroui/react";
import { SearchIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { FormEvent, useState } from "react";

import {
  AdminPage,
  Empty,
  FilterSelect,
  Loading,
  Pages,
  qs,
  TableBox,
  useApi,
  useFormat,
} from "@/features/admin/admin-page";
import { api } from "@/lib/api";
import { withI18n } from "@/lib/i18n";

export const getStaticProps = withI18n("admin");

const LIMIT = 20;

export default function CoursesPage() {
  return (
    <AdminPage section="courses">
      <Moderation />
    </AdminPage>
  );
}

function Moderation() {
  const { t } = useTranslation(["admin", "common"]);
  const f = useFormat();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [hidden, setHidden] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string>();
  const { data, reload } = useApi<Page<AdminCourseDto>>(
    `/admin/courses?${qs({ q, hidden, page, limit: LIMIT })}`,
  );

  const search = (e: FormEvent) => {
    e.preventDefault();
    setQ(text.trim());
    setPage(1);
  };

  const toggle = async (course: AdminCourseDto) => {
    setBusy(course.id);
    try {
      await api(`/admin/courses/${course.id}`, {
        method: "PATCH",
        body: { hidden: !course.hiddenByAdmin },
      });
      addToast({
        color: "success",
        title: t(course.hiddenByAdmin ? "courses.unhidden" : "courses.hidden"),
      });
      await reload();
    } catch {
      // The API client has already shown the error.
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <form className="w-full sm:max-w-sm" role="search" onSubmit={search}>
          <Input
            aria-label={t("courses.search")}
            placeholder={t("courses.search")}
            startContent={<SearchIcon size={16} />}
            value={text}
            onValueChange={setText}
          />
        </form>
        <FilterSelect
          label={t("courses.visibility")}
          options={[
            ["false", t("courses.shown")],
            ["true", t("courses.hiddenLabel")],
          ]}
          value={hidden}
          onChange={(v) => {
            setHidden(v);
            setPage(1);
          }}
        />
      </div>
      <p className="text-small text-default-500">{t("courses.hint")}</p>
      {!data ? (
        <Loading />
      ) : !data.items.length ? (
        <Empty />
      ) : (
        <>
          <p className="text-small text-default-500">
            {t("total", { count: data.total })}
          </p>
          <TableBox>
            <thead>
              <tr>
                <th>{t("stats.course")}</th>
                <th>{t("stats.owner")}</th>
                <th>{t("courses.language")}</th>
                <th>{t("jobs.created")}</th>
                <th>{t("courses.visibility")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.items.map((c) => (
                <tr key={c.id}>
                  <td className="max-w-72">
                    <p className="truncate" title={c.title}>
                      {c.title}
                    </p>
                  </td>
                  <td className="whitespace-nowrap">{c.ownerEmail ?? "—"}</td>
                  <td>{t(`common:languages.${c.language}`)}</td>
                  <td className="whitespace-nowrap">{f.date(c.createdAt)}</td>
                  <td>
                    <Chip
                      color={c.hiddenByAdmin ? "warning" : "success"}
                      size="sm"
                      variant="flat"
                    >
                      {t(
                        c.hiddenByAdmin
                          ? "courses.hiddenLabel"
                          : "courses.shown",
                      )}
                    </Chip>
                  </td>
                  <td>
                    <Button
                      color={c.hiddenByAdmin ? "primary" : "warning"}
                      isLoading={busy === c.id}
                      size="sm"
                      variant="flat"
                      onPress={() => toggle(c)}
                    >
                      {t(c.hiddenByAdmin ? "courses.unhide" : "courses.hide")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableBox>
          <Pages
            limit={LIMIT}
            page={page}
            total={data.total}
            onChange={setPage}
          />
        </>
      )}
    </div>
  );
}
