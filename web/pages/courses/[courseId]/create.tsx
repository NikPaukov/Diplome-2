import { useTranslation } from "next-i18next";
import { useRouter } from "next/router";

import { CreationWizard } from "@/features/course-creation/wizard";
import DefaultLayout from "@/layouts/default";
import { withI18n } from "@/lib/i18n";

export const getServerSideProps = withI18n(
  "courseCreation",
  "sources",
  "generation",
);

export default function CreateCoursePage() {
  const { t } = useTranslation("courseCreation");
  const { query } = useRouter();

  return (
    <DefaultLayout requireUser title={t("wizardTitle")}>
      {typeof query.courseId === "string" && (
        <CreationWizard key={query.courseId} courseId={query.courseId} />
      )}
    </DefaultLayout>
  );
}
