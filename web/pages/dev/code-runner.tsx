import type { GetStaticPropsContext } from "next";

import { Card, CardBody } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { useState } from "react";

import CodeTask, {
  CodeSubmission,
  CodeTaskContent,
} from "@/features/code-runner/code-task";
import DefaultLayout from "@/layouts/default";
import { DEV_AUTH } from "@/lib/auth";
import { withI18n } from "@/lib/i18n";

// Exists only with NEXT_PUBLIC_DEV_AUTH=1: exercises <CodeTask> without a server.
export const getStaticProps = (ctx: GetStaticPropsContext) =>
  DEV_AUTH ? withI18n("codeRunner")(ctx) : { notFound: true as const };

const TASKS: CodeTaskContent[] = [
  {
    statement:
      'Write `wordStats(text)` that returns `{ words, longest }`: the number of words in the text (separated by spaces) and the longest word (the first one on a tie, "" for an empty text).',
    language: "javascript",
    entrypoint: "wordStats",
    starterCode: "function wordStats(text) {\n  // your code\n}\n",
    tests: [
      {
        name: "two words",
        args: ["hello world"],
        expected: { words: 2, longest: "hello" },
        hidden: false,
      },
      {
        name: "one word",
        args: ["stezhka"],
        expected: { words: 1, longest: "stezhka" },
        hidden: false,
      },
      {
        name: "empty text",
        args: [""],
        expected: { words: 0, longest: "" },
        hidden: false,
      },
      {
        name: "extra spaces",
        args: ["  a  bb "],
        expected: { words: 2, longest: "bb" },
        hidden: true,
      },
      {
        name: "tie",
        args: ["ab cd"],
        expected: { words: 2, longest: "ab" },
        hidden: true,
      },
      {
        name: "sentence",
        args: ["the quick brown fox"],
        expected: { words: 4, longest: "quick" },
        hidden: true,
      },
    ],
  },
  {
    statement:
      "Write `mean_and_max(nums)` that returns a pair `(mean, maximum)` of a non-empty list of numbers.",
    language: "python",
    entrypoint: "mean_and_max",
    starterCode: "def mean_and_max(nums):\n    pass\n",
    tests: [
      { name: "integers", args: [[1, 2, 3]], expected: [2, 3], hidden: false },
      {
        name: "floats",
        args: [[0.1, 0.2]],
        expected: [0.15, 0.2],
        hidden: false,
      },
      { name: "single", args: [[-5]], expected: [-5, -5], hidden: false },
      { name: "negatives", args: [[-1, -3]], expected: [-2, -1], hidden: true },
      {
        name: "long",
        args: [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
        expected: [5.5, 10],
        hidden: true,
      },
      { name: "thirds", args: [[1, 1, 2]], expected: [4 / 3, 2], hidden: true },
    ],
  },
];

export default function CodeRunnerDemo() {
  const { t } = useTranslation("codeRunner");
  const [submitted, setSubmitted] = useState<CodeSubmission>();

  return (
    <DefaultLayout title="Code runner">
      <div className="flex flex-col gap-6">
        {TASKS.map((task) => (
          <Card key={task.entrypoint}>
            <CardBody className="p-3 sm:p-6">
              <CodeTask task={task} onSubmit={setSubmitted} />
            </CardBody>
          </Card>
        ))}
        {submitted && (
          <p data-testid="submitted">
            onSubmit:{" "}
            {t("score", {
              passed: submitted.passed,
              total: submitted.total,
              percent: Math.round(submitted.score * 100),
            })}
          </p>
        )}
      </div>
    </DefaultLayout>
  );
}
