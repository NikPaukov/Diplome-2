import { useTranslation } from "next-i18next";
import { useId } from "react";

import { Blaze } from "./blaze";
import { Eyebrow } from "./eyebrow";

/** skipped: behind like done, but drawn as a hollow pine ring and spoken as skipped. */
export type TrailState = "done" | "skipped" | "current" | "ahead";

export type TrailStep = {
  key: string;
  state: TrailState;
  label: React.ReactNode;
  /** Vertical only: small label above, and content below the step label. */
  eyebrow?: React.ReactNode;
  children?: React.ReactNode;
};

const LABEL: Record<TrailState, string> = {
  done: "text-foreground",
  skipped: "text-default-500",
  current: "font-semibold text-foreground",
  ahead: "text-default-500",
};

function Marker({ state }: { state: TrailState }) {
  if (state === "current")
    return <Blaze className="border-foreground" height={22} />;

  return (
    <span
      className={`block h-4 w-4 shrink-0 rounded-full ${state === "done" ? "bg-primary" : state === "skipped" ? "border-[3px] border-primary bg-content1" : "border-2 border-ahead bg-content1"}`}
    />
  );
}

/**
 * A sequence with a current position, drawn as a marked route: done = solid line and filled dot,
 * current = the blaze, ahead = dashed line and hollow dot. An ordered list; each step's state and a
 * summary are spoken. Horizontal labels are visually hidden below `sm` (the caller shows the current one).
 */
export function Trail({
  steps,
  label,
  vertical,
}: {
  steps: TrailStep[];
  /** Accessible name of the list. */
  label: string;
  vertical?: boolean;
}) {
  const { t } = useTranslation("common");
  const summaryId = useId();
  const behind = (s: TrailStep) => s.state === "done" || s.state === "skipped";
  const done = steps.filter(behind).length;
  const line = (step: TrailStep) =>
    behind(step) ? "bg-primary" : vertical ? "bg-dash-y" : "bg-dash-x";

  return (
    <>
      <p className="sr-only" id={summaryId}>
        {t("trail.summary", { done, total: steps.length })}
      </p>
      <ol
        aria-describedby={summaryId}
        aria-label={label}
        className={
          vertical ? "flex flex-col" : "grid auto-cols-fr grid-flow-col"
        }
      >
        {steps.map((step, i) => {
          const last = i === steps.length - 1;
          const text = (
            <span className={LABEL[step.state]}>
              {step.label}
              <span className="sr-only">, {t(`trail.${step.state}`)}</span>
            </span>
          );

          return vertical ? (
            <li
              key={step.key}
              aria-current={step.state === "current" ? "step" : undefined}
              className="flex gap-3.5"
            >
              <span
                aria-hidden
                className="flex w-5 shrink-0 flex-col items-center"
              >
                <span className={step.state === "current" ? "" : "mt-1"}>
                  <Marker state={step.state} />
                </span>
                {!last && <span className={`w-[3px] flex-1 ${line(step)}`} />}
              </span>
              <div
                className={`relative flex min-w-0 flex-1 flex-col gap-0.5 ${last ? "" : "pb-5"}`}
              >
                {step.eyebrow && (
                  <Eyebrow
                    className={
                      step.state === "current"
                        ? "text-blaze-text"
                        : "text-default-500"
                    }
                  >
                    {step.eyebrow}
                  </Eyebrow>
                )}
                {text}
                {step.children}
              </div>
            </li>
          ) : (
            <li
              key={step.key}
              aria-current={step.state === "current" ? "step" : undefined}
              className="flex min-w-0 flex-col gap-2.5"
            >
              <span aria-hidden className="flex h-6 items-center">
                <Marker state={step.state} />
                {!last && <span className={`h-[3px] flex-1 ${line(step)}`} />}
              </span>
              <span className="sr-only break-words pr-3 text-small sm:not-sr-only">
                {text}
              </span>
            </li>
          );
        })}
      </ol>
    </>
  );
}
