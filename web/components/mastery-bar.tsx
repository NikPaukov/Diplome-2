import { useTranslation } from "next-i18next";

/** reached: at or above the target; below: a finished topic under the target (hatched); learning: still in progress. */
export type MasteryState = "reached" | "below" | "learning";

const FILL: Record<MasteryState, string> = {
  reached: "bg-primary",
  below: "bg-hatch",
  learning: "bg-learning",
};

/**
 * Mastery of one sub-topic: label, value and an optional note in text, then the bar with an optional
 * target tick. The bar is decorative; the text carries the value and, through `note`, the state.
 */
export function MasteryBar({
  label,
  value,
  state,
  target,
  note,
}: {
  label: React.ReactNode;
  /** 0..1 */
  value: number;
  state: MasteryState;
  target?: number;
  note?: string;
}) {
  const { t } = useTranslation("common");
  const pct = (v: number) => Math.round(v * 100);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between gap-3 text-small">
        <span className="min-w-0 break-words">{label}</span>
        <span
          className={`shrink-0 font-mono font-medium ${state === "below" ? "text-danger-600" : note ? "text-default-500" : ""}`}
        >
          {t("percent", { n: pct(value) })}
          {note && ` · ${note}`}
        </span>
      </div>
      <div aria-hidden className="relative h-2 rounded-full bg-track">
        <span
          className={`absolute inset-y-0 left-0 rounded-full ${FILL[state]}`}
          style={{ width: `${pct(value)}%` }}
        />
        {target !== undefined && (
          <span
            className="absolute -top-1 h-4 w-0.5 bg-foreground"
            style={{ left: `${pct(target)}%` }}
          />
        )}
      </div>
    </div>
  );
}
