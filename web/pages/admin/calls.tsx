import type { LlmCallDto, Page } from "@stezhka/shared";

import { Input } from "@heroui/react";
import { LlmOutcome, LlmStep } from "@stezhka/shared";
import { useTranslation } from "next-i18next";
import { useState } from "react";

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
import { withI18n } from "@/lib/i18n";

export const getStaticProps = withI18n("admin");

const LIMIT = 50;

export default function CallsPage() {
  return (
    <AdminPage section="calls">
      <Calls />
    </AdminPage>
  );
}

function Calls() {
  const { t } = useTranslation("admin");
  const f = useFormat();
  const [filters, setFilters] = useState({ step: "", outcome: "", model: "" });
  const [page, setPage] = useState(1);
  const [model, setModel] = useState("");
  const { data } = useApi<Page<LlmCallDto>>(
    `/admin/llm-calls?${qs({ ...filters, page, limit: LIMIT })}`,
  );
  const filter = (key: keyof typeof filters) => (value: string) => {
    setFilters({ ...filters, [key]: value });
    setPage(1);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <FilterSelect
          label={t("stats.step")}
          options={LlmStep.options.map((s) => [s, t(`steps.${s}`)])}
          value={filters.step}
          onChange={filter("step")}
        />
        <FilterSelect
          label={t("stats.outcome")}
          options={LlmOutcome.options.map((o) => [o, t(`outcomes.${o}`)])}
          value={filters.outcome}
          onChange={filter("outcome")}
        />
        <Input
          className="w-full sm:w-56"
          description={t("calls.modelHint")}
          label={t("stats.model")}
          size="sm"
          value={model}
          onBlur={() => filter("model")(model.trim())}
          onKeyDown={(e) => e.key === "Enter" && filter("model")(model.trim())}
          onValueChange={setModel}
        />
      </div>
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
                <th>{t("calls.time")}</th>
                <th>{t("stats.step")}</th>
                <th>{t("stats.model")}</th>
                <th>{t("calls.attempt")}</th>
                <th>{t("stats.outcome")}</th>
                <th>{t("stats.tokensIn")}</th>
                <th>{t("stats.tokensOut")}</th>
                <th>{t("calls.duration")}</th>
                <th>{t("stats.cost")}</th>
                <th>{t("calls.user")}</th>
                <th>{t("calls.error")}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.items.map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap">{f.date(c.createdAt)}</td>
                  <td>{t(`steps.${c.step}`)}</td>
                  <td className="whitespace-nowrap">
                    {c.model}
                    <span className="text-default-400"> · {c.provider}</span>
                  </td>
                  <td>{c.attempt}</td>
                  <td
                    className={
                      c.outcome === "ok" ? "text-success" : "text-danger"
                    }
                  >
                    {t(`outcomes.${c.outcome}`)}
                  </td>
                  <td>{f.num(c.inputTokens)}</td>
                  <td>{f.num(c.outputTokens)}</td>
                  <td>{f.ms(c.durationMs)}</td>
                  <td title={t(`calls.costSource.${c.costSource}`)}>
                    {f.usd(c.cost)}
                  </td>
                  <td className="whitespace-nowrap">{c.userEmail ?? "—"}</td>
                  <td className="max-w-72 truncate" title={c.error}>
                    {c.error ?? ""}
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
