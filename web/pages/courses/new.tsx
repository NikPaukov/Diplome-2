import type { CreationDto } from "@stezhka/shared";

import { Card, CardBody } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { useRouter } from "next/router";

import { showError } from "@/features/course-creation/job";
import {
  EMPTY_QUESTIONNAIRE,
  QuestionnaireForm,
} from "@/features/course-creation/questionnaire-form";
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
      <Card className="mx-auto max-w-2xl">
        <CardBody className="flex flex-col gap-4 p-4 sm:p-6">
          <h1 className="text-2xl font-bold">{t("newTitle")}</h1>
          <p className="text-default-600">{t("newIntro")}</p>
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
        </CardBody>
      </Card>
    </DefaultLayout>
  );
}
