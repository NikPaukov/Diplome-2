import type { AdaptationBody, CourseDto, OfferDto } from "@stezhka/shared";

import { addToast, Button, Progress } from "@heroui/react";
import { i18n, useTranslation } from "next-i18next";
import { useState } from "react";

import { useLiveJob } from "@/features/course-creation/job";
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
  const offer = course.offer;
  const [busy, setBusy] = useState<AdaptationBody["action"]>();
  const { live } = useLiveJob(
    offer?.kind === "reinforcing" ? offer.job : null,
    () => void onChanged(),
  );

  if (!offer) return null;
  const title = course.modules.find((m) => m.id === offer.moduleId)?.title;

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

  const button = (
    action: AdaptationBody["action"],
    label: string,
    primary = false,
    disabled = false,
  ) => (
    <Button
      color={primary ? "primary" : "default"}
      isDisabled={disabled || (!!busy && busy !== action)}
      isLoading={busy === action}
      variant={primary ? "solid" : "flat"}
      onPress={() => decide(action)}
    >
      {label}
    </Button>
  );

  if (offer.kind === "reinforcing") {
    const job = live ?? offer.job;
    const done = job.steps.filter((s) => s.status === "done").length;

    return (
      <Box>
        <p className="font-semibold">{t("reinforcing.title", { title })}</p>
        <Progress
          aria-label={t("reinforcing.title", { title })}
          size="sm"
          value={(done / STEPS.length) * 100}
        />
        <p className="text-small text-default-600">{t("reinforcing.hint")}</p>
      </Box>
    );
  }

  return (
    <Box>
      <p className="font-semibold">{t(`${offer.kind}.title`, { title })}</p>
      <Topics offer={offer} />
      {offer.kind === "reinforce" ? (
        <>
          <p className="text-small">{t("reinforce.hint")}</p>
          {offer.lastJob && (
            <p className="text-small text-danger-600" role="alert">
              {t(`reinforce.${offer.lastJob.status}`)}
            </p>
          )}
          {!offer.canReinforce && !offer.lastJob && (
            <p className="text-small text-default-600">
              {t("reinforce.limit")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {button(
              "reinforce",
              t("reinforce.yes"),
              offer.canReinforce,
              !offer.canReinforce,
            )}
            {button(
              "continue",
              offer.nextModuleId
                ? t("reinforce.continue")
                : t("reinforce.finish"),
              !offer.canReinforce,
            )}
          </div>
        </>
      ) : (
        <>
          <p className="text-small">{t("skip.hint")}</p>
          <div className="flex flex-wrap gap-2">
            {button("skip", t("skip.yes"), true)}
            {button("take", t("skip.take"))}
          </div>
        </>
      )}
    </Box>
  );
}

function Box({ children }: { children: React.ReactNode }) {
  return (
    <section
      aria-live="polite"
      className="flex flex-col gap-3 rounded-large border-1 border-primary-200 bg-primary-50 p-4"
    >
      {children}
    </section>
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
    <ul className="flex flex-col gap-1 text-small">
      {topics.map((x) => (
        <li key={x.id}>
          {t("topicLine", {
            title: x.title,
            percent: pct(x.probability),
            bar: pct(bar),
            context: offer.kind,
          })}
        </li>
      ))}
    </ul>
  );
}
