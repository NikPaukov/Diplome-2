import type { RegenerationDto, ResourceDto } from "@stezhka/shared";

import { addToast, Button, Progress, Textarea } from "@heroui/react";
import { RefreshCwIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useCallback, useEffect, useState } from "react";

import { showError } from "./errors";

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

  if (running)
    return (
      <div aria-live="polite" className="flex flex-col gap-2" role="status">
        <Progress
          isIndeterminate
          aria-label={t("regenerate.running")}
          size="sm"
        />
        <p className="text-small text-default-600">{t("regenerate.running")}</p>
      </div>
    );

  const kind = resource.type === "lecture" ? "lecture" : "task";
  const valid = comment.trim().length >= 3;

  return (
    <div className="flex flex-col gap-3">
      {live?.status === "failed" && (
        <p className="text-small text-danger-600" role="alert">
          {t("regenerate.failed")}
        </p>
      )}
      {open ? (
        <div className="flex flex-col gap-3 rounded-large bg-content2 p-4">
          <Textarea
            description={t(`regenerate.hint.${kind}`)}
            label={t("regenerate.comment")}
            maxLength={1000}
            minRows={2}
            value={comment}
            onValueChange={setComment}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-small text-default-500">
              {t("regenerate.left", { count: state.left })}
            </span>
            <Button variant="flat" onPress={() => setOpen(false)}>
              {t("regenerate.cancel")}
            </Button>
            <Button
              color="primary"
              isDisabled={!valid}
              isLoading={busy}
              onPress={submit}
            >
              {t("regenerate.submit")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            isDisabled={state.left === 0}
            size="sm"
            startContent={<RefreshCwIcon aria-hidden size={16} />}
            variant="flat"
            onPress={() => setOpen(true)}
          >
            {t(`regenerate.open.${kind}`)}
          </Button>
          <span className="text-small text-default-500">
            {state.left === 0
              ? t("regenerate.none")
              : t("regenerate.left", { count: state.left })}
          </span>
        </div>
      )}
    </div>
  );
}
