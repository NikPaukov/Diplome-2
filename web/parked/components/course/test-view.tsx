import { Question, Resource } from "@/types/api/course";
import { Enrollment, TestAttempt } from "@/types/api/enrollment";
import { useEffect, useState } from "react";
import ApiClient from "@/components/api";
import { WithPagination } from "@/types/api/api";
import ReadOnlyEditor from "@/components/read-only-tiptap";
import { useTranslation } from "next-i18next";
import moment from "moment";

export function TestViewer({
                             resource,
                             enrollment,
                             onComplete
                           }: {
  resource: Omit<Resource, "details"> & {
    details: {
      questions: Question[];
      passRate: number;
      showCorrectAnswers: boolean;
      maxAttempts: number;
      timeLimit?: number;
    };
  };
  enrollment: Enrollment;
  onComplete: any;
}) {
  const { t } = useTranslation("clientCourseTest");
  const [testAttempt, setTestAttempt] = useState<TestAttempt | null>(null);
  const [completedAttempts, setCompletedAttempts] = useState<TestAttempt[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [selectedAnswers, setSelectedAnswers] = useState<string[]>([]);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const formatTime = (seconds: number) => {
    const min = Math.floor(seconds / 60);
    const sec = seconds % 60;
    return `${min.toString().padStart(2, "0")}:${sec.toString().padStart(2, "0")}`;
  };
  useEffect(() => {
    if (!testAttempt || !resource.details.timeLimit) return;
    const endTime = moment(testAttempt.createdAt).add(resource.details.timeLimit, 'minutes').toDate();

    const interval = setInterval(() => {
      const now = Date.now();
      const diff = endTime - now;
      if (diff <= 0) {
        clearInterval(interval);
        fetchTestAttempt();
      } else {
        setTimeLeft(Math.floor(diff/1000));
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [testAttempt, resource]);
  const fetchTestAttempt = async (newIndex?: number) => {
    const res = await ApiClient.get<WithPagination<TestAttempt>>(
      `/test-attempts/by-resource`,
      true,
      {
        params: {
          resourceId: resource.id,
          enrollmentId: enrollment.id
        }
      }
    );

    const ongoing = res.docs.find((el) => !el.isCompleted);
    if (ongoing) {
      setTestAttempt(ongoing);
      getPreSelectedAmswers(ongoing, newIndex);
    }
    setCompletedAttempts(res.docs.filter((el) => el.isCompleted));
    setLoading(false);
  };

  const createTestAttempt = async () => {
    const res = await ApiClient.post<TestAttempt>("/test-attempts", true, {
      enrollment: enrollment.id,
      testResource: resource.id
    });
    setTestAttempt(res);
  };
  const getPreSelectedAmswers = (otherTestAttempt?: TestAttempt, newIndex?: number) => {
    setSelectedAnswers([]);
    if (otherTestAttempt || testAttempt) {
      const question = resource.details.questions[newIndex || selectedIndex];
      const answered = (otherTestAttempt || testAttempt)!.answers.find((a) => a.question === question.id);
      if (answered) {
        setSelectedAnswers(answered?.answers);
      }
    }
  };
  useEffect(getPreSelectedAmswers, [selectedIndex]);
  const handleAnswerSelect = (value: string) => {
    if (resource.details.questions[selectedIndex].correctAnswerLength === 1) {
      setSelectedAnswers([value]);
    } else {
      setSelectedAnswers((prev) =>
        prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]
      );
    }

  };
  const handleCompleteAttempt = async () => {
    await handleSaveAnswer();
    if (!testAttempt) return;
    const res = await ApiClient.post<TestAttempt>(`/test-attempts/${testAttempt.id}/complete`, true, {});
    if (res.hasPassed) {
      onComplete(resource.id);
    }
    fetchTestAttempt();
  };


  const handleSaveAnswer = async () => {
    if (!testAttempt) return;
    await ApiClient.post(`/test-attempts/${testAttempt.id}/answer`, true, {
      answer: {
        question: resource.details.questions[selectedIndex].id,
        answers: selectedAnswers
      }
    });
    let newIndex = selectedIndex;
    if (selectedIndex < resource.details.questions.length - 1) {
      setSelectedIndex((prev) => prev + 1);
      newIndex++;
    }
    fetchTestAttempt(newIndex);
  };

  useEffect(() => {
    fetchTestAttempt();
  }, [resource]);

  if (loading) {
    return <div className="p-4 text-center">{t("loading")}</div>;
  }

  if (!testAttempt && !completedAttempts.length) {
    return (
      <div className="p-4 text-center">
        <button className="bg-primary text-white px-4 py-2 rounded" onClick={createTestAttempt}>
          {t("start")} {resource.name}
        </button>
      </div>
    );
  }

  if (completedAttempts.length) {
    const highestScore = Math.max(...completedAttempts.map((a) => a.passagePercent || 0));
    return (
      <div className="p-4">
        <p className="mb-2">{t("completedAttempts")}: <strong>{completedAttempts.length}</strong></p>
        <p className="mb-2">{t("highestScore")}: <strong>{highestScore.toFixed(2)}%</strong></p>
        <p className="mb-2">{t("passRate")}: <strong>{resource.details.passRate || 0}%</strong></p>
        <p className="w-full text-medium">
          {t("result")}:{" "}
          {highestScore >= (resource.details.passRate || 0)
            ? <span className="text-success">{t("passed")}</span>
            : <span className="text-danger">{t("failed")}</span>}
        </p>
        {!testAttempt && completedAttempts.length < (resource.details.maxAttempts ?? 1) && (
          <button className="bg-primary text-white px-4 py-2 rounded" onClick={createTestAttempt}>
            {t("startNew")}
          </button>
        )}
      </div>
    );
  }

  if (testAttempt) {
    const currentQuestion = resource.details.questions[selectedIndex];
    const answered = testAttempt.answers.find((a) => a.question === currentQuestion.id);

    return (
      <div className="p-4 flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {resource.details.questions.map((q, idx) => {
            const answered = testAttempt.answers.some((a) => (a.question as any).id === q.id);
            return (
              <button
                key={q.id}
                onClick={() => setSelectedIndex(idx)}
                className={`px-3 py-1 rounded shadow-white  ${
                  selectedIndex === idx
                    ? "bg-primary text-white"
                    : answered
                      ? "bg-success-200"
                      : "bg-background"
                }`}
              >
                Q{idx + 1}
              </button>
            );
          })}
        </div>

        <div className="bg-content2 rounded p-4">
          <h3 className="font-bold text-lg mb-2">{currentQuestion.title}</h3>
          {timeLeft !== null && (
            <div className="text-right text-danger text-lg font-bold">
              ⏱ {formatTime(timeLeft)}
            </div>
          )}
          <div className="mb-4">
            <ReadOnlyEditor key={currentQuestion.id} html={currentQuestion.text || ""} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
            {(currentQuestion.answers || []).map((ans) => (
              <label
                key={ans.value}
                className="flex items-start gap-3 bg-background p-3 rounded hover:shadow-md cursor-pointer"
              >
                <input
                  type={currentQuestion.correctAnswerLength === 1 ? "radio" : "checkbox"}
                  name="answer"
                  value={ans.value}
                  checked={selectedAnswers.includes(ans.value)}
                  onChange={() => handleAnswerSelect(ans.value)}
                  className="mt-1"
                />
                <div className="flex flex-col w-full">
                  <span>{ans.value}</span>
                  {ans.image && (
                    <img
                      src={ans.image}
                      alt="Answer"
                      className="mt-2 w-full h-auto max-h-96 object-contain rounded"
                    />
                  )}
                </div>
              </label>
            ))}
          </div>

          <div className="flex flex-row justify-between w-full">
            <button
              className="bg-primary text-white px-4 py-2 rounded"
              onClick={handleSaveAnswer}
            >
              {t("saveAnswer")}
            </button>
            {selectedIndex === resource.details.questions.length - 1 && (
              <button
                className="bg-success-200 text-white px-4 py-2 rounded"
                onClick={handleCompleteAttempt}
              >
                {t("completeAttempt")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return null;
}
