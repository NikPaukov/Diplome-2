import type { CallMetrics, StatsDto } from "@stezhka/shared";

import { Card, CardBody, Input } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { useState } from "react";

import {
  AdminPage,
  Empty,
  Loading,
  qs,
  TableBox,
  useApi,
  useFormat,
} from "@/features/admin/admin-page";
import { withI18n } from "@/lib/i18n";

export const getStaticProps = withI18n("admin");

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export default function StatsPage() {
  return (
    <AdminPage section="stats">
      <Stats />
    </AdminPage>
  );
}

function Stats() {
  const { t } = useTranslation("admin");
  const [from, setFrom] = useState(isoDay(new Date(Date.now() - 29 * DAY)));
  const [to, setTo] = useState(isoDay(new Date()));
  // Inclusive UTC days: [from 00:00, the day after `to` 00:00).
  const valid = from && to && from <= to;
  const { data } = useApi<StatsDto>(
    valid
      ? `/admin/stats?${qs({
          from: `${from}T00:00:00Z`,
          to: new Date(Date.parse(`${to}T00:00:00Z`) + DAY).toISOString(),
        })}`
      : null,
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <Input
          className="w-44"
          label={t("stats.from")}
          type="date"
          value={from}
          onValueChange={setFrom}
        />
        <Input
          className="w-44"
          label={t("stats.to")}
          type="date"
          value={to}
          onValueChange={setTo}
        />
        <p className="text-small text-default-500">{t("stats.utc")}</p>
      </div>
      {!data ? (
        <Loading />
      ) : (
        <>
          <Totals data={data} />
          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t("stats.daily")}</h2>
            <MetricsTable
              bar
              keyLabel={t("stats.day")}
              rows={data.daily.map((d) => [d.day, d])}
            />
          </section>
          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t("stats.byStep")}</h2>
            <MetricsTable
              bar
              keyLabel={t("stats.step")}
              rows={data.byStep.map((d) => [t(`steps.${d.step}`), d])}
            />
          </section>
          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t("stats.byModel")}</h2>
            <MetricsTable
              bar
              keyLabel={t("stats.model")}
              rows={data.byModel.map((d) => [d.model, d])}
            />
          </section>
          <Outcomes data={data} />
          <Courses data={data} />
          <p className="text-small text-default-500">{t("stats.notes")}</p>
        </>
      )}
    </div>
  );
}

function Totals({ data }: { data: StatsDto }) {
  const { t } = useTranslation("admin");
  const f = useFormat();
  const m = data.totals;
  const tiles: [string, string][] = [
    [t("stats.calls"), f.num(m.calls)],
    [t("stats.requests"), f.num(m.requests)],
    [t("stats.validShare"), m.requests ? f.pct(m.validShare) : "—"],
    [t("stats.cost"), f.usd(m.cost)],
    [t("stats.tokensIn"), f.num(m.inputTokens)],
    [t("stats.tokensOut"), f.num(m.outputTokens)],
    [t("stats.avgMs"), f.ms(m.avgMs)],
    [t("stats.p95Ms"), f.ms(m.p95Ms)],
    [t("stats.generatedCourses"), f.num(data.courses.generated)],
    [t("stats.avgCourseCost"), f.usd(data.courses.avgCost)],
    [t("stats.avgModuleCost"), f.usd(data.courses.avgContentCostPerModule)],
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {tiles.map(([label, value]) => (
        <Card key={label} className="surface" shadow="none">
          <CardBody className="gap-1">
            <p className="text-small text-default-500">{label}</p>
            <p className="text-xl font-semibold tabular-nums">{value}</p>
          </CardBody>
        </Card>
      ))}
    </div>
  );
}

/** Metrics per group; `bar` draws the cost share of each row behind its cost cell. */
function MetricsTable({
  rows,
  keyLabel,
  bar,
}: {
  rows: [string, CallMetrics][];
  keyLabel: string;
  bar?: boolean;
}) {
  const { t } = useTranslation("admin");
  const f = useFormat();
  const max = Math.max(...rows.map(([, m]) => m.cost), 0);

  if (!rows.length) return <Empty />;

  return (
    <TableBox>
      <thead>
        <tr>
          <th>{keyLabel}</th>
          <th className="min-w-40">{t("stats.cost")}</th>
          <th>{t("stats.calls")}</th>
          <th>{t("stats.validShare")}</th>
          <th>{t("stats.tokensIn")}</th>
          <th>{t("stats.tokensOut")}</th>
          <th>{t("stats.avgMs")}</th>
          <th>{t("stats.p95Ms")}</th>
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {rows.map(([key, m]) => (
          <tr key={key}>
            <td className="whitespace-nowrap">{key}</td>
            <td>
              <div className="flex items-center gap-2">
                {bar && (
                  <div
                    aria-hidden
                    className="h-2 rounded-full bg-primary"
                    style={{ width: `${max ? (m.cost / max) * 80 : 0}px` }}
                  />
                )}
                {f.usd(m.cost)}
              </div>
            </td>
            <td>{f.num(m.calls)}</td>
            <td>{m.requests ? f.pct(m.validShare) : "—"}</td>
            <td>{f.num(m.inputTokens)}</td>
            <td>{f.num(m.outputTokens)}</td>
            <td>{f.ms(m.avgMs)}</td>
            <td>{f.ms(m.p95Ms)}</td>
          </tr>
        ))}
      </tbody>
    </TableBox>
  );
}

function Outcomes({ data }: { data: StatsDto }) {
  const { t } = useTranslation("admin");
  const f = useFormat();

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{t("stats.byOutcome")}</h2>
      {!data.byOutcome.length ? (
        <Empty />
      ) : (
        <TableBox>
          <thead>
            <tr>
              <th>{t("stats.outcome")}</th>
              <th>{t("stats.calls")}</th>
              <th className="min-w-40">{t("stats.share")}</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {data.byOutcome.map((o) => (
              <tr key={o.outcome}>
                <td>{t(`outcomes.${o.outcome}`)}</td>
                <td>{f.num(o.calls)}</td>
                <td>
                  <div className="flex items-center gap-2">
                    <div
                      aria-hidden
                      className={`h-2 rounded-full ${o.outcome === "ok" ? "bg-success" : "bg-danger"}`}
                      style={{ width: `${o.share * 80}px` }}
                    />
                    {f.pct(o.share)}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
    </section>
  );
}

function Courses({ data }: { data: StatsDto }) {
  const { t } = useTranslation("admin");
  const f = useFormat();

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{t("stats.topCourses")}</h2>
      {!data.courses.top.length ? (
        <Empty />
      ) : (
        <TableBox>
          <thead>
            <tr>
              <th>{t("stats.course")}</th>
              <th>{t("stats.owner")}</th>
              <th>{t("stats.cost")}</th>
              <th>{t("stats.contentCost")}</th>
              <th>{t("stats.modules")}</th>
              <th>{t("stats.perModule")}</th>
              <th>{t("stats.calls")}</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {data.courses.top.map((c) => (
              <tr key={c.courseId}>
                <td className="max-w-64 truncate" title={c.title}>
                  {c.title ?? (
                    <span className="text-default-400">
                      {t("stats.deletedCourse")}
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap">{c.ownerEmail ?? "—"}</td>
                <td>{f.usd(c.cost)}</td>
                <td>{f.usd(c.contentCost)}</td>
                <td>{c.modules || "—"}</td>
                <td>{c.modules ? f.usd(c.contentCost / c.modules) : "—"}</td>
                <td>{f.num(c.calls)}</td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
    </section>
  );
}
