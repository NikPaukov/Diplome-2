import type { CodeTest, ResourceDto } from "@stezhka/shared";

import { Button, Spinner } from "@heroui/react";
import {
  CheckCircle2Icon,
  EyeOffIcon,
  MinusCircleIcon,
  PlayIcon,
  RotateCcwIcon,
  XCircleIcon,
} from "lucide-react";
import { useTranslation } from "next-i18next";
import { KeyboardEvent, useId, useRef, useState } from "react";

import { loadPython, RunResult, runTests, TestResult } from "./runner";

import Markdown from "@/features/course-view/markdown";

export type CodeTaskContent = Extract<ResourceDto, { type: "code" }>["content"];

export type CodeSubmission = {
  code: string;
  /** passed / total, 0..1 */
  score: number;
  passed: number;
  total: number;
  tests: TestResult[];
};

type Props = {
  task: CodeTaskContent;
  initialCode?: string;
  disabled?: boolean;
  onSubmit: (result: CodeSubmission) => void;
};

const TIMEOUT_MS = 10000;
const json = (v: unknown) => JSON.stringify(v);

/** Needs the `codeRunner` i18n namespace on the page. */
export default function CodeTask({
  task,
  initialCode,
  disabled,
  onSubmit,
}: Props) {
  const { t } = useTranslation("codeRunner");
  const hintId = useId();
  const [code, setCode] = useState(initialCode ?? task.starterCode);
  const [phase, setPhase] = useState<"idle" | "loading" | "running">("idle");
  const [runtimeError, setRuntimeError] = useState(false);
  const [run, setRun] = useState<{
    tests: CodeTest[];
    result: RunResult;
    submit: boolean;
  }>();
  const escaped = useRef(false);
  const busy = phase !== "idle";

  const execute = async (submit: boolean) => {
    const tests = submit ? task.tests : task.tests.filter((x) => !x.hidden);

    setRuntimeError(false);
    try {
      if (task.language === "python") {
        setPhase("loading");
        await loadPython();
      }
      setPhase("running");
      const result = await runTests({
        language: task.language,
        code,
        entrypoint: task.entrypoint,
        tests,
        timeoutMs: TIMEOUT_MS,
      });

      setRun({ tests, result, submit });
      if (submit)
        onSubmit({
          code,
          score: result.total ? result.passed / result.total : 0,
          passed: result.passed,
          total: result.total,
          tests: result.tests,
        });
    } catch {
      setRuntimeError(true);
    } finally {
      setPhase("idle");
    }
  };

  // Tab indents; Esc then Tab leaves the editor (keyboard users must be able to get out).
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab" && !e.shiftKey && !escaped.current) {
      e.preventDefault();
      const el = e.currentTarget;
      const { selectionStart: start, selectionEnd: end } = el;
      const indent = task.language === "python" ? "    " : "  ";

      setCode(code.slice(0, start) + indent + code.slice(end));
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + indent.length;
      });
    }
    escaped.current = e.key === "Escape";
  };

  return (
    <div className="flex flex-col gap-5">
      <Markdown className="text-large" text={task.statement} />
      <p className="font-mono text-tiny text-default-500">
        {t("entrypoint", {
          name: task.entrypoint,
          language: t(`languages.${task.language}`),
        })}
      </p>
      <div className="flex flex-col gap-1.5">
        <label className="text-small font-medium" htmlFor={hintId + "editor"}>
          {t("editor")}
        </label>
        {/* The learner types here: a light bordered field, not the dark block used for code to read. */}
        <textarea
          aria-describedby={hintId}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          className="min-h-64 w-full resize-y rounded-medium border border-default-400 bg-content1 px-4 py-3 font-mono text-small leading-relaxed text-foreground outline-none transition-colors hover:border-default-500 focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus read-only:bg-content2"
          id={hintId + "editor"}
          readOnly={disabled || busy}
          rows={Math.min(25, Math.max(10, code.split("\n").length + 2))}
          spellCheck={false}
          value={code}
          wrap="off"
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <p className="text-tiny text-default-500" id={hintId}>
          {t("editorHint")}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          className="bg-content1"
          isDisabled={disabled || busy}
          startContent={<PlayIcon aria-hidden size={16} />}
          variant="bordered"
          onPress={() => execute(false)}
        >
          {t("run")}
        </Button>
        <Button
          className="font-semibold"
          color="primary"
          isDisabled={disabled || busy}
          onPress={() => execute(true)}
        >
          {t("submit")}
        </Button>
        <Button
          className="sm:ml-auto"
          isDisabled={disabled || busy || code === task.starterCode}
          startContent={<RotateCcwIcon aria-hidden size={16} />}
          variant="light"
          onPress={() => setCode(task.starterCode)}
        >
          {t("reset")}
        </Button>
      </div>
      <div aria-live="polite" className="flex flex-col gap-4">
        {busy && (
          <div className="flex items-center gap-3 rounded-medium bg-content2 px-5 py-4 text-default-500">
            <Spinner size="sm" />
            {t(phase === "loading" ? "loadingRuntime" : "running")}
          </div>
        )}
        {runtimeError && <Notice color="danger">{t("runtimeError")}</Notice>}
        {!busy && run && <Results run={run} />}
      </div>
    </div>
  );
}

function Results({
  run: { tests, result, submit },
}: {
  run: { tests: CodeTest[]; result: RunResult; submit: boolean };
}) {
  const { t } = useTranslation("codeRunner");
  const hidden = tests
    .map((x, i) => [x, result.tests[i]] as const)
    .filter(([x]) => x.hidden);

  return (
    <div className="flex flex-col gap-4 border-t border-divider pt-5">
      {result.timedOut && (
        <Notice color="warning">
          {t("timedOut", { seconds: TIMEOUT_MS / 1000 })}
        </Notice>
      )}
      {result.loadError !== undefined && (
        <Notice color="danger">
          {t("loadError")}
          <Pre>{result.loadError}</Pre>
        </Notice>
      )}
      <div className="flex flex-col gap-1">
        <p className="font-heading text-[1.375rem] font-semibold leading-tight tracking-[-0.015em]">
          {t(submit ? "score" : "publicScore", {
            passed: result.passed,
            total: result.total,
            percent: Math.round((100 * result.passed) / (result.total || 1)),
          })}
        </p>
        {hidden.length > 0 && (
          <p className="flex items-center gap-2 text-default-500">
            <EyeOffIcon aria-hidden size={16} />
            {t("hidden", {
              passed: hidden.filter(([, r]) => r?.passed).length,
              total: hidden.length,
            })}
          </p>
        )}
      </div>
      {result.loadError === undefined && (
        <div className="overflow-x-auto rounded-medium border border-divider">
          <table className="w-full min-w-[34rem] text-small">
            <caption className="sr-only">{t("publicTests")}</caption>
            <thead className="bg-content2 text-left">
              <tr>
                <th className="px-4 py-2.5 font-semibold">{t("test")}</th>
                <th className="px-4 py-2.5 font-semibold">{t("result")}</th>
                <th className="px-4 py-2.5 font-semibold">{t("args")}</th>
                <th className="px-4 py-2.5 font-semibold">{t("expected")}</th>
                <th className="px-4 py-2.5 font-semibold">{t("actual")}</th>
              </tr>
            </thead>
            {tests.map((test, i) =>
              test.hidden ? null : (
                <TestRows key={i} result={result.tests[i]} test={test} />
              ),
            )}
          </table>
        </div>
      )}
    </div>
  );
}

const STATUS = {
  passed: { Icon: CheckCircle2Icon, color: "text-primary" },
  failed: { Icon: XCircleIcon, color: "text-danger-600" },
  notRun: { Icon: MinusCircleIcon, color: "text-default-500" },
};

/** One public test: a row of values, then a row for the exception or printed output when there is one. */
function TestRows({ test, result }: { test: CodeTest; result?: TestResult }) {
  const { t } = useTranslation("codeRunner");
  const status = !result ? "notRun" : result.passed ? "passed" : "failed";
  const { Icon, color } = STATUS[status];
  const cell = "px-4 py-2.5 align-top";
  const mono = `${cell} max-w-[14rem] whitespace-pre-wrap break-all font-mono text-tiny`;

  return (
    <tbody className="border-t border-divider">
      <tr>
        <td className={`${cell} font-medium`}>{test.name}</td>
        <td className={`${cell} whitespace-nowrap`}>
          <span
            className={`inline-flex items-center gap-1.5 font-medium ${color}`}
          >
            <Icon aria-hidden size={16} />
            {t(status)}
          </span>
          {result && (
            <span className="block font-mono text-tiny text-default-500">
              {t("ms", { ms: result.durationMs })}
            </span>
          )}
        </td>
        <td className={mono}>{test.args.map(json).join(", ")}</td>
        <td className={mono}>{json(test.expected)}</td>
        <td className={mono}>{result?.actual ?? "—"}</td>
      </tr>
      {(result?.error !== undefined || !!result?.output) && (
        <tr>
          <td className="px-4 pb-3" colSpan={5}>
            {result?.error !== undefined && (
              <Field label={t("error")}>{result.error}</Field>
            )}
            {result?.output && (
              <Field label={t("output")}>{result.output}</Field>
            )}
          </td>
        </tr>
      )}
    </tbody>
  );
}

const Field = ({ label, children }: { label: string; children: string }) => (
  <div className="mt-1 text-small">
    <span className="text-default-500">{label}</span>
    <Pre>{children}</Pre>
  </div>
);

const Pre = ({ children }: { children: string }) => (
  <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-small bg-content2 p-3 font-mono text-tiny text-foreground">
    {children}
  </pre>
);

const Notice = ({
  color,
  children,
}: {
  color: "danger" | "warning";
  children: React.ReactNode;
}) => (
  <div
    className={`rounded-medium px-5 py-4 text-small ${color === "danger" ? "bg-danger-50 text-danger-700" : "bg-blaze-tint text-blaze-ink"}`}
    role="status"
  >
    {children}
  </div>
);
