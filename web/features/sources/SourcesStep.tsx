import type { JobDto, SourceDto, SourcesStateDto } from "@stezhka/shared";

import {
  addToast,
  Button,
  Card,
  CardBody,
  Chip,
  Progress,
  Spinner,
} from "@heroui/react";
import { FileTextIcon, GlobeIcon, UploadIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  api,
  ApiError,
  authHeaders,
  BASE_URL,
  streamEvents,
  toastError,
} from "@/lib/api";

type Props = { courseId: string; onDone: () => void };
type Upload = { name: string; progress: number };

const ACCEPT = ".pdf,.txt,.md,application/pdf,text/plain,text/markdown";
const EXTENSIONS = /\.(pdf|txt|md)$/i;
const RESYNC_MS = 2000;
const running = (job?: JobDto) =>
  job?.status === "queued" || job?.status === "running";

/**
 * Wizard step for the `sources` course status (UC-3): web search, approval, own files, indexing.
 * Needs the `sources` i18n namespace on the page. Calls onDone once the course has left the `sources` status.
 */
export function SourcesStep({ courseId, onDone }: Props) {
  const { t, i18n } = useTranslation("sources");
  const [state, setState] = useState<SourcesStateDto | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const autoStarted = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const base = `/courses/${courseId}/sources`;

  /** Translated toast for this step's error codes, the common one otherwise. */
  const notify = useCallback(
    (e: unknown) => {
      const key = `sources:errors.${(e as ApiError)?.code}`;

      if (e instanceof ApiError && i18n.exists(key))
        addToast({ color: "danger", title: t(key) });
      else toastError(e);
    },
    [i18n, t],
  );

  const reload = useCallback(async () => {
    try {
      setState(await api<SourcesStateDto>(base, { toast: false }));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [base]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
      await reload();
    }
  };

  const search = () =>
    act(() => api(`${base}/search`, { method: "POST", toast: false }));

  useEffect(() => {
    void reload();
  }, [reload]);

  // The first visit starts the search (FR-6); the server refuses a second concurrent one.
  useEffect(() => {
    if (!state || autoStarted.current) return;
    autoStarted.current = true;
    if (!state.searchJob && !state.indexJob) void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Follow the running job over SSE; after a drop or at the end, re-sync with a plain GET.
  const active = [state?.searchJob, state?.indexJob].find(running);
  const activeId = active?.id;

  useEffect(() => {
    if (!activeId) return;
    const abort = new AbortController();

    (async () => {
      let finished = false;

      while (!finished && !abort.signal.aborted) {
        try {
          await streamEvents(
            `/jobs/${activeId}/events`,
            (event) => {
              const job = JSON.parse(event.data) as JobDto;
              const key = job.type === "indexing" ? "indexJob" : "searchJob";

              finished = !running(job);
              setState((s) => s && { ...s, [key]: job });
              // indexing changes the sources one by one
              if (job.type === "indexing") void reload();
            },
            abort.signal,
          );
        } catch {
          // dropped connection: fall through to the re-sync
        }
        if (abort.signal.aborted) return;
        if (!finished) await new Promise((r) => setTimeout(r, RESYNC_MS));
        await reload();
      }
    })();

    return () => abort.abort();
  }, [activeId, reload]);

  const uploadFiles = async (files: File[]) => {
    const errors: string[] = [];

    for (const file of files) {
      const error = !EXTENSIONS.test(file.name)
        ? "unsupported_file_type"
        : state && file.size > state.limits.maxFileBytes
          ? "file_too_large"
          : null;

      if (error) {
        errors.push(`${file.name}: ${t(`errors.${error}`)}`);
        continue;
      }
      setUpload({ name: file.name, progress: 0 });
      try {
        await sendFile(
          `${base}/upload?name=${encodeURIComponent(file.name)}`,
          file,
          (progress) => setUpload({ name: file.name, progress }),
        );
      } catch (e) {
        const code = e instanceof ApiError ? e.code : "unknown";
        const key = `sources:errors.${code}`;

        errors.push(
          `${file.name}: ${i18n.exists(key) ? t(key) : (e as Error).message}`,
        );
      }
    }
    setUpload(null);
    setUploadErrors(errors);
    await reload();
  };

  if (!state) {
    return loadFailed ? (
      <div className="flex flex-col items-center gap-3 py-12 text-center">
        <p className="text-default-500">{t("loadFailed")}</p>
        <Button variant="bordered" onPress={() => void reload()}>
          {t("retry")}
        </Button>
      </div>
    ) : (
      <div className="flex justify-center py-12">
        <Spinner size="lg" />
      </div>
    );
  }

  const { sources, searchJob, indexJob, searchesLeft, limits } = state;
  const web = sources.filter((s) => s.origin === "web");
  const uploads = sources.filter((s) => s.origin === "upload");
  const chosen = sources.filter(
    (s) => s.status === "proposed" || s.status === "approved",
  );
  const searching = running(searchJob);
  const confirmed = !!indexJob;
  const indexed = sources.filter((s) => s.status === "indexed");
  const failed = sources.filter((s) => s.status === "failed");
  const locked = busy || !!upload || confirmed;

  return (
    <section className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h2 className="text-[1.75rem] leading-tight tracking-[-0.02em] sm:text-[2.125rem]">
          {t("title")}
        </h2>
        <p className="max-w-prose text-default-500">
          {t(confirmed ? "introIndex" : "intro")}
        </p>
      </header>

      {!confirmed && (
        <SearchStatus
          busy={busy}
          found={web.length}
          job={searchJob}
          searchesLeft={searchesLeft}
          onSearch={() => void search()}
        />
      )}

      {indexJob && (
        <IndexStatus
          busy={busy}
          failed={failed.length}
          indexed={indexed.length}
          job={indexJob}
          onRetry={() =>
            act(() =>
              api(`/jobs/${indexJob.id}/retry`, {
                method: "POST",
                toast: false,
              }),
            )
          }
        />
      )}

      {sources.length > 0 && (
        <ul className="flex flex-col gap-3">
          {(confirmed
            ? sources.filter((s) => s.status !== "rejected")
            : [...web, ...uploads]
          ).map((source) => (
            <SourceItem
              key={source.id}
              disabled={locked}
              source={source}
              onDelete={() =>
                act(() =>
                  api(`${base}/${source.id}`, {
                    method: "DELETE",
                    toast: false,
                  }),
                )
              }
              onStatus={(status) =>
                act(() =>
                  api(`${base}/${source.id}`, {
                    method: "PATCH",
                    body: { status },
                    toast: false,
                  }),
                )
              }
            />
          ))}
        </ul>
      )}

      {!confirmed && (
        <div className="flex flex-col gap-3 rounded-large border border-dashed border-ahead p-5">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              className="bg-content1"
              isDisabled={locked || uploads.length >= limits.maxFiles}
              startContent={<UploadIcon aria-hidden size={16} />}
              variant="bordered"
              onPress={() => fileInput.current?.click()}
            >
              {t("upload")}
            </Button>
            <span className="text-small text-default-500">
              {t("uploadHint", {
                size: Math.round(limits.maxFileBytes / 2 ** 20),
                count: limits.maxFiles,
              })}
            </span>
          </div>
          <input
            ref={fileInput}
            multiple
            accept={ACCEPT}
            aria-label={t("upload")}
            className="hidden"
            type="file"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);

              e.target.value = "";
              if (files.length) void uploadFiles(files);
            }}
          />
          {upload && (
            <Progress
              aria-label={t("uploading", { name: upload.name })}
              classNames={{ track: "bg-track" }}
              label={t("uploading", { name: upload.name })}
              size="sm"
              value={Math.round(upload.progress * 100)}
            />
          )}
          {uploadErrors.length > 0 && (
            <ul className="text-small text-danger-600" role="alert">
              {uploadErrors.map((error) => (
                <li key={error} className="break-words">
                  {error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!confirmed && (
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <Button
            isDisabled={locked || searching}
            variant="bordered"
            onPress={() =>
              act(async () => {
                await api(`${base}/skip`, { method: "POST", toast: false });
                onDone();
              })
            }
          >
            {t("skip")}
          </Button>
          <Button
            className="font-semibold"
            color="primary"
            isDisabled={locked || searching || chosen.length === 0}
            isLoading={busy}
            onPress={() =>
              act(() =>
                api(`${base}/confirm`, { method: "POST", toast: false }),
              )
            }
          >
            {t("confirm", { count: chosen.length })}
          </Button>
        </div>
      )}

      {indexJob?.status === "done" && (
        <div className="flex justify-end">
          <Button className="font-semibold" color="primary" onPress={onDone}>
            {t("next")}
          </Button>
        </div>
      )}
    </section>
  );
}

function SearchStatus({
  job,
  busy,
  found,
  searchesLeft,
  onSearch,
}: {
  job?: JobDto;
  busy: boolean;
  found: number;
  searchesLeft: number;
  onSearch: () => void;
}) {
  const { t } = useTranslation("sources");

  if (!job || running(job)) {
    return (
      <Card className="surface" shadow="none">
        <CardBody className="flex flex-row items-center gap-3 p-5">
          <Spinner size="sm" />
          <div>
            <p>{t("searching")}</p>
            <p className="text-small text-default-500">{t("searchingHint")}</p>
          </div>
        </CardBody>
      </Card>
    );
  }
  const message =
    job.status !== "done"
      ? "searchFailed"
      : found === 0
        ? "nothingFound"
        : null;

  return (
    <div className="flex flex-col gap-2">
      {message && (
        <Card className="bg-blaze-tint text-blaze-ink" shadow="none">
          <CardBody className="px-5 py-4">
            <p>{t(message)}</p>
            <p className="text-small">{t("noSourcesHint")}</p>
          </CardBody>
        </Card>
      )}
      {searchesLeft > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            className="bg-content1"
            isDisabled={busy}
            startContent={<GlobeIcon aria-hidden size={16} />}
            variant="bordered"
            onPress={onSearch}
          >
            {t("searchAgain")}
          </Button>
          <span className="text-small text-default-500">
            {t("searchAgainHint")}
          </span>
        </div>
      )}
    </div>
  );
}

function IndexStatus({
  job,
  indexed,
  failed,
  busy,
  onRetry,
}: {
  job: JobDto;
  indexed: number;
  failed: number;
  busy: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation("sources");

  if (running(job)) {
    const { done = 0, total = 0, label } = job.progress ?? {};

    return (
      <Progress
        showValueLabel
        aria-label={t("indexing")}
        classNames={{ track: "bg-track" }}
        label={label ? t("indexingSource", { title: label }) : t("indexing")}
        maxValue={Math.max(total, 1)}
        value={done}
        valueLabel={`${done} / ${total}`}
      />
    );
  }
  if (job.status !== "done") {
    return (
      <Card className="bg-danger-50 text-danger-700" shadow="none">
        <CardBody className="flex flex-col items-start gap-3 p-4">
          <p>{t("indexingFailed")}</p>
          <Button
            className="border-danger-600 bg-content1 text-danger-600"
            isDisabled={busy}
            variant="bordered"
            onPress={onRetry}
          >
            {t("retry")}
          </Button>
        </CardBody>
      </Card>
    );
  }

  return (
    <Card
      className={
        indexed
          ? "bg-success-50 text-success-700"
          : "bg-blaze-tint text-blaze-ink"
      }
      shadow="none"
    >
      <CardBody className="px-5 py-4">
        <p>{t("indexed", { indexed, total: indexed + failed })}</p>
        {failed > 0 && indexed > 0 && (
          <p className="text-small">{t("partlyFailed")}</p>
        )}
        {indexed === 0 && <p className="text-small">{t("noneIndexed")}</p>}
      </CardBody>
    </Card>
  );
}

const STATUS_COLOR = {
  proposed: "default",
  approved: "primary",
  rejected: "default",
  indexed: "success",
  failed: "danger",
} as const;

function SourceItem({
  source,
  disabled,
  onStatus,
  onDelete,
}: {
  source: SourceDto;
  disabled: boolean;
  onStatus: (status: "proposed" | "rejected") => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation("sources");
  const rejected = source.status === "rejected";
  const safeUrl =
    source.url && /^https?:\/\//i.test(source.url) ? source.url : undefined;
  const failure = `failure.${source.error}`;

  return (
    <li>
      <Card className={`surface ${rejected ? "opacity-60" : ""}`} shadow="none">
        <CardBody className="flex flex-col gap-2 p-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-1 items-start gap-2">
              {source.origin === "web" ? (
                <GlobeIcon
                  className="mt-1 shrink-0 text-default-400"
                  size={16}
                />
              ) : (
                <FileTextIcon
                  className="mt-1 shrink-0 text-default-400"
                  size={16}
                />
              )}
              <div className="min-w-0">
                <h3
                  className={`break-words font-medium ${rejected ? "line-through" : ""}`}
                >
                  {source.title}
                </h3>
                {safeUrl && (
                  <a
                    className="block truncate text-small text-primary underline-offset-2 hover:underline"
                    href={safeUrl}
                    rel="noopener noreferrer nofollow"
                    target="_blank"
                  >
                    {safeUrl}
                  </a>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Chip size="sm" variant="bordered">
                {t(`origin.${source.origin}`)}
              </Chip>
              <Chip
                color={STATUS_COLOR[source.status]}
                size="sm"
                variant="flat"
              >
                {t(`status.${source.status}`)}
              </Chip>
            </div>
          </div>
          {source.summary && (
            <p className="line-clamp-3 break-words text-small text-default-500">
              {source.summary}
            </p>
          )}
          {source.status === "indexed" && (
            <p className="text-small text-default-500">
              {t("chunks", { count: source.chunkCount })}
            </p>
          )}
          {source.status === "failed" && (
            <p className="text-small text-danger-600">
              {i18n.exists(`sources:${failure}`)
                ? t(failure)
                : t("failure.unknown")}
            </p>
          )}
          {!disabled &&
            (source.status === "proposed" || rejected) &&
            source.origin === "web" && (
              <Button
                className="self-start"
                variant="bordered"
                onPress={() => onStatus(rejected ? "proposed" : "rejected")}
              >
                {t(rejected ? "restore" : "reject")}
              </Button>
            )}
          {!disabled && source.origin === "upload" && (
            <Button
              className="self-start text-danger-600"
              variant="bordered"
              onPress={onDelete}
            >
              {t("delete")}
            </Button>
          )}
        </CardBody>
      </Card>
    </li>
  );
}

/** XHR instead of fetch: only XHR reports upload progress. The file is the raw body. */
async function sendFile(
  path: string,
  file: File,
  onProgress: (fraction: number) => void,
): Promise<SourceDto> {
  const headers = await authHeaders();

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.open("POST", `${BASE_URL}/api${path}`);
    for (const [name, value] of Object.entries(headers))
      xhr.setRequestHeader(name, value);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body: { code?: string; message?: string } = {};

      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // empty or non-JSON body
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as SourceDto);
      else
        reject(
          new ApiError(
            xhr.status,
            (body.code || "unknown").toLowerCase(),
            body.message || xhr.statusText,
          ),
        );
    };
    xhr.onerror = () => reject(new ApiError(0, "network", "Network error"));
    xhr.send(file);
  });
}
