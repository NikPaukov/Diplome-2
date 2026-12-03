import type { RegenerationDto, ResourceDto } from "@stezhka/shared";

import { addToast, Button, Progress, Textarea } from "@heroui/react";
import { RefreshCwIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useCallback, useEffect, useState } from "react";

import { showError } from "./errors";

import { field } from "@/components/field";
import { useLiveJob } from "@/features/course-creation/job";
import { api } from "@/lib/api";

/**
 * "Regenerate with a comment" under a lecture or task (FR-22, UC-12). Runs as a job; when it is done the page
 * reloads the course and shows the new version. Mount with `key={resource.id}`.
 */
export function Regenerate({
  courseId,
  resource,
  onDone,
}: {
  courseId: string;
  resource: ResourceDto;
  onDone: () => void;
}) {
  const { t } = useTranslation("generation");
  const [state, setState] = useState<RegenerationDto>();
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/courses/${courseId}/resources/${resource.id}`;

  const load = useCallback(
    () =>
      api<RegenerationDto>(`${base}/regeneration`, { toast: false }).then(
        (s) => {
          setState(s);

          return s;
        },
      ),
    [base],
  );

  useEffect(() => {
    load().catch(() => {
      // the control just stays hidden
    });
  }, [load, resource.version]);

  const { live } = useLiveJob(state?.job ?? null, async () => {
    const s = await load().catch(() => undefined);

    if (s?.job?.status === "done") {
      addToast({ color: "success", title: t("regenerate.done") });
      onDone();
    } else addToast({ color: "danger", title: t("regenerate.failed") });
  });
  const running = live?.status === "queued" || live?.status === "running";

  const submit = async () => {
    setBusy(true);
    try {
      setState(
        await api<RegenerationDto>(`${base}/regenerate`, {
          method: "POST",
          body: { comment: comment.trim() },
          toast: false,
        }),
      );
      setOpen(false);
      setComment("");
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;

  // The page footer is a wrapping row: the form and the progress take a line of their own.
  if (running)
    return (
      <div
        aria-live="polite"
        className="surface flex basis-full flex-col gap-3 p-5"
        role="status"
      >
        <Progress
          isIndeterminate
          aria-label={t("regenerate.running")}
          classNames={{ track: "bg-track", indicator: "bg-blaze" }}
          size="sm"
        />
        <p className="text-small text-default-500">{t("regenerate.running")}</p>
      </div>
    );

  const kind = resource.type === "lecture" ? "lecture" : "task";
  const valid = comment.trim().length >= 3;

  return (
    <div className={`flex flex-col gap-3 ${open ? "basis-full" : ""}`}>
      {live?.status === "failed" && (
        <p
          className="rounded-medium bg-danger-50 px-4 py-3 text-small text-danger-700"
          role="alert"
        >
          {t("regenerate.failed")}
        </p>
      )}
      {open ? (
        <div className="surface flex flex-col gap-4 p-5 sm:p-6">
          <Textarea
            {...field}
            description={t(`regenerate.hint.${kind}`)}
            label={t("regenerate.comment")}
            labelPlacement="outside"
            maxLength={1000}
            minRows={2}
            value={comment}
            onValueChange={setComment}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto font-mono text-tiny text-default-500">
              {t("regenerate.left", { count: state.left })}
            </span>
            <Button variant="light" onPress={() => setOpen(false)}>
              {t("regenerate.cancel")}
            </Button>
            {/* Secondary: the page keeps its one primary action (mark as read / next). */}
            <Button
              className="bg-content1 font-semibold"
              isDisabled={!valid}
              isLoading={busy}
              variant="bordered"
              onPress={submit}
            >
              {t("regenerate.submit")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
          <Button
            className="-ml-3 text-default-500 data-[hover=true]:text-foreground"
            isDisabled={state.left === 0}
            startContent={<RefreshCwIcon aria-hidden size={16} />}
            variant="light"
            onPress={() => setOpen(true)}
          >
            {t(`regenerate.open.${kind}`)}
            {state.left > 0 &&
              ` · ${t("regenerate.leftShort", { count: state.left })}`}
          </Button>
          {state.left === 0 && (
            <span className="text-small text-default-500">
              {t("regenerate.none")}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
