import type { CreationDto } from "@stezhka/shared";

import { useTranslation } from "next-i18next";
import { useRouter } from "next/router";

import { PageHeader } from "@/components/page-header";
import { showError } from "@/features/course-creation/job";
import {
  EMPTY_QUESTIONNAIRE,
  QuestionnaireForm,
} from "@/features/course-creation/questionnaire-form";
import { StageTrail } from "@/features/course-creation/wizard";
import { useUser } from "@/context/user";
import DefaultLayout from "@/layouts/default";
import { api } from "@/lib/api";
import { withI18n } from "@/lib/i18n";

export const getStaticProps = withI18n("courseCreation");

export default function NewCoursePage() {
  const { t } = useTranslation("courseCreation");
  const router = useRouter();
  const { user } = useUser();

  return (
    <DefaultLayout requireUser title={t("newTitle")}>
      <div className="flex flex-col gap-8">
        <PageHeader lede={t("newIntro")} title={t("newTitle")} />
        <StageTrail status="draft" />
        <div className="surface max-w-2xl p-5 sm:p-8">
          <QuestionnaireForm
            initial={{
              ...EMPTY_QUESTIONNAIRE,
              language: user?.language ?? EMPTY_QUESTIONNAIRE.language,
            }}
            submitLabel={t("form.create")}
            onSubmit={async (values) => {
              try {
                const { course } = await api<CreationDto>("/courses", {
                  method: "POST",
                  body: values,
                  toast: false,
                });

                await router.push(`/courses/${course.id}/create`);
              } catch (e) {
                showError(e);
              }
            }}
          />
        </div>
      </div>
    </DefaultLayout>
  );
}
