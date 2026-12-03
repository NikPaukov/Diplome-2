import type { AdaptationBody, CourseDto, OfferDto } from "@stezhka/shared";

import { addToast, Progress, Spinner } from "@heroui/react";
import { i18n, useTranslation } from "next-i18next";
import { useState } from "react";

import { TopicBar } from "./mastery";

import { Blaze } from "@/components/blaze";
import { Eyebrow } from "@/components/eyebrow";
import { useLiveJob } from "@/features/course-creation/job";
import { moduleLabel } from "@/features/course-view/sidebar";
import { api, ApiError, toastError } from "@/lib/api";

const pct = (p: number) => Math.round(p * 100);

/** Toast for a failed action: this feature's error codes first, then the common ones. */
export function showError(e: unknown) {
  const key = `adaptation:errors.${e instanceof ApiError ? e.code : ""}`;

  if (e instanceof ApiError && i18n?.exists(key))
    addToast({ color: "danger", title: i18n.t(key) });
  else toastError(e);
}

// Remediation job steps (server modules/generation/remediation.ts), in order.
const STEPS = ["prepare", "lecture", "quiz", "publish"];

/**
 * The pending reinforce / skip decision (FR-29/30, UC-10), derived by the server from stored state, so it is back
 * after a reload. Nothing is generated or skipped until the learner presses a button.
 */
export function OfferPanel({
  course,
  onChanged,
}: {
  course: CourseDto;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation("adaptation");
  const { t: tc } = useTranslation("courseView");
  const offer = course.offer;
  const [busy, setBusy] = useState<AdaptationBody["action"]>();
  const { live } = useLiveJob(
    offer?.kind === "reinforcing" ? offer.job : null,
    () => void onChanged(),
  );

  if (!offer) return null;
  const module = course.modules.find((m) => m.id === offer.moduleId);
  const title = module?.title;
  const eyebrow = (word: string) =>
    module ? `${moduleLabel(course, module, tc)} · ${word}` : word;

  const decide = async (action: AdaptationBody["action"]) => {
    setBusy(action);
    try {
      await api(`/courses/${course.id}/adaptation`, {
        method: "POST",
        body: { moduleId: offer.moduleId, action },
        toast: false,
      });
      await onChanged();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(undefined);
    }
  };

  const choice = (
    action: AdaptationBody["action"],
    label: string,
    hint: string,
    primary: boolean,
    disabled = false,
  ) => (
    <Choice
      busy={busy === action}
      disabled={disabled || (!!busy && busy !== action)}
      hint={hint}
      label={label}
      primary={primary}
      onPress={() => decide(action)}
    />
  );

  if (offer.kind === "reinforcing") {
    const job = live ?? offer.job;
    const done = job.steps.filter((s) => s.status === "done").length;

    return (
      <Box>
        <Eyebrow className="text-blaze-text">
          {eyebrow(t("reinforcing.eyebrow"))}
        </Eyebrow>
        <h2 className="text-[1.5rem] leading-tight sm:text-[1.75rem]">
          {t("reinforcing.title", { title })}
        </h2>
        <p className="max-w-prose text-default-500">{t("reinforcing.hint")}</p>
        <Progress
          aria-label={t("reinforcing.title", { title })}
          classNames={{ track: "bg-track", indicator: "bg-blaze" }}
          size="sm"
          value={(done / STEPS.length) * 100}
        />
        <p className="text-small text-default-500">
          {t("reinforcing.steps", { done, total: STEPS.length })}
        </p>
      </Box>
    );
  }

  const reinforce = offer.kind === "reinforce";

  return (
    <Box>
      <div className="flex flex-col gap-2">
        <Eyebrow>{eyebrow(t(`${offer.kind}.eyebrow`))}</Eyebrow>
        <h2 className="max-w-prose text-[1.5rem] leading-tight sm:text-[1.75rem]">
          {t(`${offer.kind}.title`, { title })}
        </h2>
      </div>
      <Topics offer={offer} />
      {reinforce && offer.lastJob && (
        <p
          className="rounded-medium bg-danger-50 px-4 py-3 text-small text-danger-700"
          role="alert"
        >
          {t(`reinforce.${offer.lastJob.status}`)}
        </p>
      )}
      <div className="flex flex-col gap-3">
        <h3 className="text-[1.0625rem]">{t("whereNext")}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {reinforce ? (
            <>
              {choice(
                "reinforce",
                t("reinforce.yes"),
                offer.canReinforce || offer.lastJob
                  ? t("reinforce.yesHint")
                  : t("reinforce.limit"),
                offer.canReinforce,
                !offer.canReinforce,
              )}
              {choice(
                "continue",
                offer.nextModuleId
                  ? t("reinforce.continue")
                  : t("reinforce.finish"),
                offer.nextModuleId
                  ? t("reinforce.continueHint")
                  : t("reinforce.finishHint"),
                !offer.canReinforce,
              )}
            </>
          ) : (
            <>
              {choice("skip", t("skip.yes"), t("skip.yesHint"), true)}
              {choice("take", t("skip.take"), t("skip.takeHint"), false)}
            </>
          )}
        </div>
      </div>
      <p className="text-tiny text-default-500">{t("mastery.meaning")}</p>
    </Box>
  );
}

function Box({ children }: { children: React.ReactNode }) {
  return (
    <section
      aria-live="polite"
      className="surface flex flex-col gap-5 rounded-2xl p-5 sm:p-8"
    >
      {children}
    </section>
  );
}

/**
 * One of the two answers, as a large card: the pine primary with the blaze, or the bordered secondary. A disabled
 * card (reinforcement used up) keeps readable text and says why in its hint.
 */
function Choice({
  label,
  hint,
  primary,
  disabled,
  busy,
  onPress,
}: {
  label: string;
  hint: string;
  primary: boolean;
  disabled: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  const look = disabled
    ? "cursor-not-allowed border border-dashed border-default-300 text-default-500"
    : primary
      ? "bg-primary text-primary-foreground hover:bg-primary-700"
      : "border border-default-300 bg-content1 hover:bg-content2";

  return (
    <button
      aria-busy={busy || undefined}
      className={`flex min-h-11 items-start gap-3.5 rounded-large p-[1.125rem] text-left transition-colors ${look}`}
      disabled={disabled || busy}
      type="button"
      onClick={onPress}
    >
      {primary && !disabled && (
        <span className="mt-0.5">
          <Blaze className="border-white" height={22} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-[1.0625rem] font-semibold">{label}</span>
        <span
          className={`text-small ${primary && !disabled ? "text-on-primary-muted" : "text-default-500"}`}
        >
          {hint}
        </span>
      </span>
      {busy && <Spinner color={primary ? "current" : "primary"} size="sm" />}
    </button>
  );
}

function Topics({
  offer,
}: {
  offer: Extract<OfferDto, { kind: "reinforce" | "skip" }>;
}) {
  const { t } = useTranslation("adaptation");
  const topics = offer.kind === "reinforce" ? offer.weakTopics : offer.topics;
  const bar = offer.kind === "reinforce" ? offer.target : offer.threshold;

  return (
    <div className="flex flex-col gap-3.5 rounded-large border border-divider p-[1.125rem]">
      {topics.map((x) => (
        <TopicBar
          key={x.id}
          bar={bar}
          note={t(`note_${offer.kind}`, { bar: pct(bar) })}
          probability={x.probability}
          spoken={t("topicLine", {
            title: x.title,
            percent: pct(x.probability),
            bar: pct(bar),
            context: offer.kind,
          })}
          state={x.probability >= bar ? "reached" : "below"}
          title={x.title}
        />
      ))}
    </div>
  );
}
