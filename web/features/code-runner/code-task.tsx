import type { CodeTest, ResourceDto } from "@stezhka/shared";

import { Button, Chip, Spinner } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { KeyboardEvent, useId, useRef, useState } from "react";

import { loadPython, RunResult, runTests, TestResult } from "./runner";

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
    <div className="flex flex-col gap-4">
      {/* Markdown shown as plain text: the web app has no markdown renderer yet. */}
      <p className="whitespace-pre-wrap">{task.statement}</p>
      <p className="text-small text-default-500">
        {t("entrypoint", {
          name: task.entrypoint,
          language: t(`languages.${task.language}`),
        })}
      </p>
      <div className="flex flex-col gap-1">
        <label className="text-small font-medium" htmlFor={hintId + "editor"}>
          {t("editor")}
        </label>
        <textarea
          aria-describedby={hintId}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          className="min-h-64 w-full resize-y rounded-medium border-2 border-default-200 bg-content1 p-3 font-mono text-small leading-relaxed outline-none focus:border-primary"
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
          isDisabled={disabled || busy}
          variant="flat"
          onPress={() => execute(false)}
        >
          {t("run")}
        </Button>
        <Button
          color="primary"
          isDisabled={disabled || busy}
          onPress={() => execute(true)}
        >
          {t("submit")}
        </Button>
        <Button
          className="sm:ml-auto"
          isDisabled={disabled || busy || code === task.starterCode}
          variant="light"
          onPress={() => setCode(task.starterCode)}
        >
          {t("reset")}
        </Button>
      </div>
      <div aria-live="polite" className="flex flex-col gap-3">
        {busy && (
          <div className="flex items-center gap-2 text-default-600">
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
    <>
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
      <p className="font-medium">
        {t(submit ? "score" : "publicScore", {
          passed: result.passed,
          total: result.total,
          percent: Math.round((100 * result.passed) / (result.total || 1)),
        })}
      </p>
      {hidden.length > 0 && (
        <p>
          {t("hidden", {
            passed: hidden.filter(([, r]) => r?.passed).length,
            total: hidden.length,
          })}
        </p>
      )}
      {result.loadError === undefined && (
        <ul className="flex flex-col gap-3">
          {tests.map((test, i) =>
            test.hidden ? null : (
              <TestCard key={i} result={result.tests[i]} test={test} />
            ),
          )}
        </ul>
      )}
    </>
  );
}

function TestCard({ test, result }: { test: CodeTest; result?: TestResult }) {
  const { t } = useTranslation("codeRunner");
  const status = !result ? "notRun" : result.passed ? "passed" : "failed";

  return (
    <li className="flex flex-col gap-2 rounded-medium border-1 border-default-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{test.name}</span>
        <Chip
          color={
            status === "passed"
              ? "success"
              : status === "failed"
                ? "danger"
                : "default"
          }
          size="sm"
          variant="flat"
        >
          {t(status)}
          {result && ` · ${t("ms", { ms: result.durationMs })}`}
        </Chip>
      </div>
      <Field label={t("args")}>{test.args.map(json).join(", ")}</Field>
      <Field label={t("expected")}>{json(test.expected)}</Field>
      {result?.actual !== undefined && (
        <Field label={t("actual")}>{result.actual}</Field>
      )}
      {result?.error !== undefined && (
        <Field label={t("error")}>{result.error}</Field>
      )}
      {result?.output && <Field label={t("output")}>{result.output}</Field>}
    </li>
  );
}

const Field = ({ label, children }: { label: string; children: string }) => (
  <div className="text-small">
    <span className="text-default-500">{label}</span>
    <Pre>{children}</Pre>
  </div>
);

const Pre = ({ children }: { children: string }) => (
  <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-small bg-default-100 p-2 font-mono text-tiny text-foreground">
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
    className={`rounded-medium p-3 text-small ${color === "danger" ? "bg-danger-50 text-danger-700" : "bg-warning-50 text-warning-800"}`}
    role="status"
  >
    {children}
  </div>
);
