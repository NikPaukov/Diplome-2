import { Pagination, Select, SelectItem, Spinner } from "@heroui/react";
import { useTranslation } from "next-i18next";
import NextLink from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useState } from "react";

import { useUser } from "@/context/user";
import DefaultLayout from "@/layouts/default";
import { api } from "@/lib/api";

const SECTIONS = [
  ["stats", "/admin"],
  ["calls", "/admin/calls"],
  ["jobs", "/admin/jobs"],
  ["settings", "/admin/settings"],
  ["courses", "/admin/courses"],
] as const;

/**
 * Admin shell: section tabs, and children only for an administrator. The guard is cosmetic;
 * every /api/admin route checks the role on the server.
 */
export function AdminPage({
  section,
  children,
}: {
  section: (typeof SECTIONS)[number][0];
  children: React.ReactNode;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const { user } = useUser();

  return (
    <DefaultLayout requireUser title={t(`nav.${section}`)}>
      {user?.role !== "admin" ? (
        <p className="py-16 text-center text-default-500">
          {t("common:errors.forbidden")}
        </p>
      ) : (
        <div className="flex flex-col gap-6">
          <nav className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <ul className="flex gap-1 border-b border-divider">
              {SECTIONS.map(([key, href]) => (
                <li key={key}>
                  <NextLink
                    aria-current={key === section ? "page" : undefined}
                    className={`flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-small ${
                      key === section
                        ? "border-primary font-semibold text-foreground"
                        : "border-transparent text-default-500 hover:text-foreground"
                    }`}
                    href={href}
                  >
                    {t(`nav.${key}`)}
                  </NextLink>
                </li>
              ))}
            </ul>
          </nav>
          {children}
        </div>
      )}
    </DefaultLayout>
  );
}

/** GET `path` (re-fetched when it changes); `reload` fetches again. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path));
    } catch {
      // The API client has already shown the error.
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { data, loading, reload };
}

/** Query string from the defined values. */
export const qs = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();

export function useFormat() {
  const { locale } = useRouter();
  const lang = locale === "en" ? "en-US" : "uk-UA";
  const num = new Intl.NumberFormat(lang);
  const usd = new Intl.NumberFormat(lang, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  });
  const pct = new Intl.NumberFormat(lang, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const date = new Intl.DateTimeFormat(lang, {
    dateStyle: "short",
    timeStyle: "medium",
  });

  return {
    num: (n: number) => num.format(n),
    usd: (n: number) => usd.format(n),
    pct: (n: number) => pct.format(n),
    ms: (n: number) => `${num.format(n)} ms`,
    date: (iso: string) => date.format(new Date(iso)),
  };
}

export function Loading() {
  return (
    <div className="flex justify-center py-10">
      <Spinner />
    </div>
  );
}

/** Horizontally scrollable table wrapper, so wide tables never widen the page. */
export function TableBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-large border border-divider bg-content1">
      <table className="w-full text-left text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:whitespace-nowrap [&_th]:bg-default-100 [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium [&_tr+tr]:border-t [&_tr+tr]:border-divider">
        {children}
      </table>
    </div>
  );
}

export function Pages({
  total,
  page,
  limit,
  onChange,
}: {
  total: number;
  page: number;
  limit: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.ceil(total / limit);

  return pages > 1 ? (
    <Pagination
      showControls
      className="self-center"
      page={page}
      total={pages}
      onChange={onChange}
    />
  ) : null;
}

export function Empty() {
  const { t } = useTranslation("admin");

  return <p className="text-default-500">{t("empty")}</p>;
}

/** Select for a list filter; the first option ("all") maps to "". */
export function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation("admin");

  return (
    <Select
      disallowEmptySelection
      className="w-full sm:w-48"
      label={label}
      selectedKeys={[value || "*"]}
      size="sm"
      onSelectionChange={(keys) =>
        onChange(keys.currentKey === "*" ? "" : String(keys.currentKey))
      }
    >
      {[["*", t("all")] as [string, string], ...options].map(([key, text]) => (
        <SelectItem key={key}>{text}</SelectItem>
      ))}
    </Select>
  );
}
