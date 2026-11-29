import type { AdminSettingsDto, Settings } from "@stezhka/shared";

import { addToast, Button, Card, CardBody, Input } from "@heroui/react";
import { Trash2Icon } from "lucide-react";
import { i18n, useTranslation } from "next-i18next";
import { FormEvent, useEffect, useState } from "react";

import {
  AdminPage,
  Loading,
  useApi,
  useFormat,
} from "@/features/admin/admin-page";
import { api, ApiError } from "@/lib/api";
import { withI18n } from "@/lib/i18n";

export const getStaticProps = withI18n("admin");

// Server-side errors are shown with validationBehavior="aria": native validity would block the next submit.
// Field groups of the form; keys of Settings missing here (added later) appear under "other".
const GROUPS: [string, (keyof Settings)[]][] = [
  ["models", ["models"]],
  ["prices", ["prices"]],
  ["cost", ["costLimitUsd", "maxAttempts", "maxConcurrentJobs"]],
  [
    "limits",
    [
      "maxGradingsPerTask",
      "maxRegenerationsPerResource",
      "maxExplanationsPerLecture",
      "maxRemediationsPerTopic",
      "maxCoursesPerUserPerDay",
      "maxSyllabusRegenerations",
    ],
  ],
  [
    "adaptation",
    [
      "passScore",
      "skipThreshold",
      "bktTransit",
      "bktSlip",
      "bktGuess",
      "initialMastery",
      "moduleHours",
    ],
  ],
  ["retrieval", ["retrievalTopK", "retrievalMinScore"]],
  ["notifications", ["reminderAfterDays"]],
];

type Value = Record<string, unknown>;
type Price = { model: string; input: number | string; output: number | string };
type Issue = {
  path: (string | number)[];
  code: string;
  message: string;
  minimum?: number;
  maximum?: number;
};

const setAt = (obj: Value, [key, ...rest]: string[], v: unknown): Value => ({
  ...obj,
  [key]: rest.length ? setAt(obj[key] as Value, rest, v) : v,
});
// An empty box stays "" so the server reports it instead of silently saving 0.
const toNumber = (text: string) => (text.trim() === "" ? "" : Number(text));

export default function SettingsPage() {
  return (
    <AdminPage section="settings">
      <SettingsForm />
    </AdminPage>
  );
}

function SettingsForm() {
  const { t } = useTranslation("admin");
  const f = useFormat();
  const { data } = useApi<AdminSettingsDto>("/admin/settings");
  const [saved, setSaved] = useState<AdminSettingsDto>();
  const [value, setValue] = useState<Value>();
  const [prices, setPrices] = useState<Price[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const current = saved ?? data;

  useEffect(() => {
    if (!current) return;
    const { prices: p, ...rest } = current.settings;

    setValue(rest);
    setPrices(Object.entries(p).map(([model, x]) => ({ model, ...x })));
  }, [current]);

  if (!current || !value) return <Loading />;

  const issueText = (issue: Issue) => {
    const key = `admin:settings.issues.${issue.code}`;

    return i18n?.exists(key)
      ? t(key, { min: issue.minimum, max: issue.maximum })
      : issue.message;
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = {
        ...value,
        prices: Object.fromEntries(
          prices
            .filter((p) => p.model.trim())
            .map(({ model, ...p }) => [model.trim(), p]),
        ),
      };

      setSaved(
        await api<AdminSettingsDto>("/admin/settings", {
          method: "PUT",
          body,
          toast: false,
        }),
      );
      setErrors({});
      addToast({ color: "success", title: t("settings.saved") });
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_error") {
        const issues = (err.details ?? []) as Issue[];

        setErrors(
          Object.fromEntries(
            issues.map((i) => [i.path.join("."), issueText(i)]),
          ),
        );
        addToast({ color: "danger", title: t("settings.invalid") });
      } else {
        addToast({
          color: "danger",
          title: t("settings.failed"),
          description: String((err as Error).message),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const listed = new Set<string>(GROUPS.flatMap(([, keys]) => keys));
  const other = Object.keys(value).filter(
    (k) => k !== "prices" && !listed.has(k),
  );
  const groups = [
    ...GROUPS,
    ...(other.length ? [["other", other] as [string, string[]]] : []),
  ];
  const priceError = (model: string, field?: string) =>
    errors[["prices", model, field].filter(Boolean).join(".")];
  const modelOptions = prices.map((p) => p.model).filter(Boolean);

  const field = (
    path: string[],
    v: unknown,
    label: string,
  ): React.ReactNode => {
    const key = path.join(".");

    if (v !== null && typeof v === "object") {
      return (
        <fieldset key={key} className="col-span-full flex flex-col gap-2">
          {label && (
            <legend className="mb-2 text-small font-medium">{label}</legend>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(v as Value).map(([k, sub]) =>
              field(
                [...path, k],
                sub,
                path[0] === "models"
                  ? t(`steps.${k}`, k)
                  : t(`settings.sub.${k}`, k),
              ),
            )}
          </div>
        </fieldset>
      );
    }
    const isText = typeof v === "string" && path[0] === "models";

    return (
      <Input
        key={key}
        description={
          i18n?.exists(`admin:settings.hints.${key}`)
            ? t(`settings.hints.${key}`)
            : undefined
        }
        errorMessage={errors[key]}
        isInvalid={!!errors[key]}
        label={label}
        list={isText ? "admin-priced-models" : undefined}
        step="any"
        type={isText ? "text" : "number"}
        validationBehavior="aria"
        value={String(v ?? "")}
        onValueChange={(text) =>
          setValue(setAt(value, path, isText ? text : toNumber(text)))
        }
      />
    );
  };

  return (
    <form className="flex flex-col gap-6" onSubmit={save}>
      {current.lastChange && (
        <p className="text-small text-default-500">
          {t("settings.lastChange", {
            email: current.lastChange.email,
            at: f.date(current.lastChange.at),
            keys: current.lastChange.keys.join(", ") || "—",
          })}
        </p>
      )}
      <datalist id="admin-priced-models">
        {modelOptions.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {groups.map(([group, keys]) => (
        <Card key={group} className="surface" shadow="none">
          <CardBody className="flex flex-col gap-4 p-4 sm:p-6">
            <div>
              <h2 className="text-lg font-semibold">
                {t(`settings.groups.${group}`)}
              </h2>
              {i18n?.exists(`admin:settings.groupHints.${group}`) && (
                <p className="text-small text-default-500">
                  {t(`settings.groupHints.${group}`)}
                </p>
              )}
            </div>
            {group === "prices" ? (
              <div className="flex flex-col gap-3">
                {prices.map((p, i) => (
                  <div
                    key={i}
                    className="flex flex-col gap-2 sm:flex-row sm:items-start"
                  >
                    {(["model", "input", "output"] as const).map((k) => (
                      <Input
                        key={k}
                        className={k === "model" ? "sm:flex-[2]" : "sm:flex-1"}
                        errorMessage={
                          k === "model"
                            ? priceError(p.model)
                            : priceError(p.model, k)
                        }
                        isInvalid={
                          !!(k === "model"
                            ? priceError(p.model)
                            : priceError(p.model, k))
                        }
                        label={t(`settings.price.${k}`)}
                        step="any"
                        type={k === "model" ? "text" : "number"}
                        validationBehavior="aria"
                        value={String(p[k])}
                        onValueChange={(text) =>
                          setPrices(
                            prices.map((x, j) =>
                              j === i
                                ? {
                                    ...x,
                                    [k]: k === "model" ? text : toNumber(text),
                                  }
                                : x,
                            ),
                          )
                        }
                      />
                    ))}
                    <Button
                      isIconOnly
                      aria-label={t("settings.price.remove")}
                      className="self-end sm:mt-2 sm:self-start"
                      variant="light"
                      onPress={() =>
                        setPrices(prices.filter((_, j) => j !== i))
                      }
                    >
                      <Trash2Icon size={18} />
                    </Button>
                  </div>
                ))}
                <Button
                  className="self-start"
                  size="sm"
                  variant="flat"
                  onPress={() =>
                    setPrices([...prices, { model: "", input: 0, output: 0 }])
                  }
                >
                  {t("settings.price.add")}
                </Button>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {keys.map((k) =>
                  // A group of one object field (models) is titled by the group alone.
                  field(
                    [k],
                    value[k],
                    keys.length > 1 ? t(`settings.fields.${k}`, k) : "",
                  ),
                )}
              </div>
            )}
          </CardBody>
        </Card>
      ))}
      <div className="sticky bottom-4 flex justify-end">
        <Button color="primary" isLoading={saving} size="lg" type="submit">
          {t("settings.save")}
        </Button>
      </div>
    </form>
  );
}
