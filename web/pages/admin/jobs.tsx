import type { AdminJobDto, Page } from "@stezhka/shared";

import { addToast, Button, Chip } from "@heroui/react";
import { JobStatus } from "@stezhka/shared";
import { useTranslation } from "next-i18next";
import { Fragment, useState } from "react";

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
const TYPES = [
  "topics",
  "sourceSearch",
  "indexing",
  "diagnostic",
  "syllabus",
  "content",
  "remediation",
  "regenerate",
  "explain",
];
const COLOR = {
  queued: "default",
  running: "primary",
  done: "success",
  stopped: "warning",
  failed: "danger",
} as const;

export default function JobsPage() {
  return (
    <AdminPage section="jobs">
      <Jobs />
    </AdminPage>
  );
}

function Jobs() {
  const { t } = useTranslation("admin");
  const f = useFormat();
  const [filters, setFilters] = useState({ status: "", type: "" });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const { data, reload } = useApi<Page<AdminJobDto>>(
    `/admin/jobs?${qs({ ...filters, page, limit: LIMIT })}`,
  );
  const filter = (key: keyof typeof filters) => (value: string) => {
    setFilters({ ...filters, [key]: value });
    setPage(1);
  };

  // Failed: re-run from the first unfinished step. Stopped (cost limit): the same, with another cost limit on top.
  const retry = async (job: AdminJobDto) => {
    setBusy(job.id);
    try {
      await api(`/jobs/${job.id}/retry`, { method: "POST" });
      addToast({
        color: "success",
        title: t(job.status === "stopped" ? "jobs.resumed" : "jobs.retried"),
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
      <div className="flex flex-col gap-3 sm:flex-row">
        <FilterSelect
          label={t("jobs.status")}
          options={JobStatus.options.map((s) => [s, t(`jobStatus.${s}`)])}
          value={filters.status}
          onChange={filter("status")}
        />
        <FilterSelect
          label={t("jobs.type")}
          options={TYPES.map((s) => [s, t(`jobTypes.${s}`)])}
          value={filters.type}
          onChange={filter("type")}
        />
      </div>
      <p className="text-small text-default-500">{t("jobs.hint")}</p>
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
                <th>{t("jobs.created")}</th>
                <th>{t("jobs.type")}</th>
                <th>{t("jobs.status")}</th>
                <th>{t("jobs.course")}</th>
                <th>{t("jobs.costVsLimit")}</th>
                <th>{t("jobs.steps")}</th>
                <th />
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.items.map((job) => (
                <Fragment key={job.id}>
                  <tr>
                    <td className="whitespace-nowrap">
                      {f.date(job.createdAt)}
                    </td>
                    <td className="whitespace-nowrap">
                      {t(`jobTypes.${job.type}`, job.type)}
                    </td>
                    <td>
                      <Chip color={COLOR[job.status]} size="sm" variant="flat">
                        {t(`jobStatus.${job.status}`)}
                      </Chip>
                    </td>
                    <td className="max-w-56">
                      <p className="truncate" title={job.courseTitle}>
                        {job.courseTitle ?? "—"}
                      </p>
                      <p className="truncate text-tiny text-default-500">
                        {job.userEmail}
                      </p>
                    </td>
                    <td
                      className={`whitespace-nowrap ${job.cost >= job.costLimit ? "text-warning-700" : ""}`}
                    >
                      {f.usd(job.cost)} / {f.usd(job.costLimit)}
                    </td>
                    <td>
                      <Button
                        aria-expanded={open === job.id}
                        isDisabled={!job.steps.length}
                        size="sm"
                        variant="light"
                        onPress={() =>
                          setOpen(open === job.id ? undefined : job.id)
                        }
                      >
                        {job.steps.filter((s) => s.status === "done").length}/
                        {job.steps.length}
                      </Button>
                    </td>
                    <td>
                      {(job.status === "failed" ||
                        job.status === "stopped") && (
                        <Button
                          color={
                            job.status === "stopped" ? "warning" : "primary"
                          }
                          isLoading={busy === job.id}
                          size="sm"
                          variant="flat"
                          onPress={() => retry(job)}
                        >
                          {t(
                            job.status === "stopped"
                              ? "jobs.resume"
                              : "jobs.retry",
                          )}
                        </Button>
                      )}
                    </td>
                  </tr>
                  {(open === job.id || job.error) && (
                    <tr>
                      <td className="bg-default-50" colSpan={7}>
                        {job.error && (
                          <p className="mb-1 text-danger">{job.error}</p>
                        )}
                        {open === job.id && (
                          <ol className="flex flex-col gap-1 text-small">
                            {job.steps.map((s) => (
                              <li key={s.name} className="flex flex-wrap gap-2">
                                <span className="font-mono">{s.name}</span>
                                <span className="text-default-500">
                                  {t(`stepStatus.${s.status}`)} ·{" "}
                                  {t("jobs.attempts", { count: s.attempts })}
                                </span>
                                {s.error && (
                                  <span className="text-danger">{s.error}</span>
                                )}
                              </li>
                            ))}
                          </ol>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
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
