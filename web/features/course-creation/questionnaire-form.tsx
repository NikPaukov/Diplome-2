import {
  Button,
  Input,
  Radio,
  RadioGroup,
  Slider,
  Textarea,
} from "@heroui/react";
import {
  DEFAULT_TARGET_MASTERY,
  Questionnaire,
  type Language,
  type Level,
} from "@stezhka/shared";
import { useTranslation } from "next-i18next";
import { FormEvent, useState } from "react";

import { field, radio } from "@/components/field";

type Field = keyof Questionnaire;
type Values = Omit<Questionnaire, "hoursPerWeek" | "weeks"> & {
  // Kept as typed text so an emptied field shows an error instead of 0.
  hoursPerWeek: string;
  weeks: string;
};

export const EMPTY_QUESTIONNAIRE: Questionnaire = {
  topic: "",
  goal: "",
  level: "beginner",
  hoursPerWeek: 4,
  weeks: 4,
  targetMastery: DEFAULT_TARGET_MASTERY,
  language: "uk",
};

const toValues = (q: Questionnaire): Values => ({
  ...q,
  hoursPerWeek: String(q.hoursPerWeek),
  weeks: String(q.weeks),
});

/** The questionnaire (FR-3), validated with the same schema as the server. `locked` fields are shown read-only. */
export function QuestionnaireForm({
  initial,
  locked = [],
  submitLabel,
  onSubmit,
}: {
  initial: Questionnaire;
  locked?: readonly Field[];
  submitLabel: string;
  onSubmit: (values: Questionnaire) => Promise<void>;
}) {
  const { t } = useTranslation(["courseCreation", "common"]);
  const [values, setValues] = useState(() => toValues(initial));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  const parsed = Questionnaire.safeParse({
    ...values,
    hoursPerWeek:
      values.hoursPerWeek === "" ? NaN : Number(values.hoursPerWeek),
    weeks: values.weeks === "" ? NaN : Number(values.weeks),
  });
  const invalid = new Set(
    parsed.success ? [] : parsed.error.issues.map((i) => i.path[0] as Field),
  );
  const error = (field: Field) =>
    touched && invalid.has(field) ? t(`form.errors.${field}`) : undefined;
  const set =
    <F extends keyof Values>(field: F) =>
    (value: Values[F]) =>
      setValues((v) => ({ ...v, [field]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!parsed.success) return;
    setBusy(true);
    try {
      await onSubmit(parsed.data);
    } finally {
      setBusy(false);
    }
  };

  const isLocked = (field: Field) => locked.includes(field);

  return (
    <form noValidate className="flex flex-col gap-5" onSubmit={submit}>
      <Input
        {...field}
        isRequired
        description={t("form.topicHint")}
        errorMessage={error("topic")}
        isDisabled={isLocked("topic")}
        isInvalid={!!error("topic")}
        label={t("form.topic")}
        maxLength={200}
        value={values.topic}
        onValueChange={set("topic")}
      />
      <Textarea
        {...field}
        isRequired
        description={t("form.goalHint")}
        errorMessage={error("goal")}
        isInvalid={!!error("goal")}
        label={t("form.goal")}
        maxLength={1000}
        minRows={2}
        value={values.goal}
        onValueChange={set("goal")}
      />
      <RadioGroup
        isRequired
        errorMessage={error("level")}
        isDisabled={isLocked("level")}
        isInvalid={!!error("level")}
        label={t("form.level")}
        orientation="horizontal"
        value={values.level}
        onValueChange={(v) => set("level")(v as Level)}
      >
        {(["beginner", "intermediate", "advanced"] as const).map((level) => (
          <Radio key={level} classNames={radio} value={level}>
            {t(`form.levels.${level}`)}
          </Radio>
        ))}
      </RadioGroup>
      <div className="grid grid-cols-2 gap-4">
        <Input
          {...field}
          isRequired
          errorMessage={error("hoursPerWeek")}
          inputMode="numeric"
          isInvalid={!!error("hoursPerWeek")}
          label={t("form.hoursPerWeek")}
          max={80}
          min={1}
          type="number"
          value={values.hoursPerWeek}
          onValueChange={set("hoursPerWeek")}
        />
        <Input
          {...field}
          isRequired
          errorMessage={error("weeks")}
          inputMode="numeric"
          isInvalid={!!error("weeks")}
          label={t("form.weeks")}
          max={52}
          min={1}
          type="number"
          value={values.weeks}
          onValueChange={set("weeks")}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Slider
          formatOptions={{ style: "percent" }}
          label={t("form.targetMastery")}
          maxValue={0.95}
          minValue={0.5}
          step={0.05}
          value={values.targetMastery}
          onChange={(v) =>
            set("targetMastery")(Math.round((v as number) * 100) / 100)
          }
        />
        <p className="text-tiny text-default-500">
          {t("form.targetMasteryHint")}
        </p>
      </div>
      <RadioGroup
        isRequired
        isDisabled={isLocked("language")}
        label={t("form.language")}
        orientation="horizontal"
        value={values.language}
        onValueChange={(v) => set("language")(v as Language)}
      >
        <Radio classNames={radio} value="uk">
          {t("common:languages.uk")}
        </Radio>
        <Radio classNames={radio} value="en">
          {t("common:languages.en")}
        </Radio>
      </RadioGroup>
      {locked.length > 0 && (
        <p className="text-small text-default-500">{t("form.lockedHint")}</p>
      )}
      <Button
        className="h-12 self-end px-6 text-medium font-semibold"
        color="primary"
        isLoading={busy}
        type="submit"
      >
        {submitLabel}
      </Button>
    </form>
  );
}
