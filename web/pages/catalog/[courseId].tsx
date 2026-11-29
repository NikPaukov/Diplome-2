import type { CoursePreviewDto } from "@stezhka/shared";
import type { GetServerSideProps } from "next";

import { fetchPublic, PreviewPage } from "@/features/catalog/preview";
import { withI18n } from "@/lib/i18n";

type Props = { preview: CoursePreviewDto | null; courseId: string };

// Server-rendered so guests and crawlers get the programme in the HTML (thesis 3.3.3).
export const getServerSideProps: GetServerSideProps<Props> = async (ctx) => {
  const courseId = String(ctx.params?.courseId);
  const preview = await fetchPublic<CoursePreviewDto>(
    `/catalog/${encodeURIComponent(courseId)}`,
  );

  if (!preview) ctx.res.statusCode = 404;

  return {
    props: { ...(await withI18n("catalog")(ctx)).props, preview, courseId },
  };
};

export default function CatalogCoursePage({ preview, courseId }: Props) {
  return (
    <PreviewPage
      joinPath={`/catalog/${encodeURIComponent(courseId)}/join`}
      preview={preview}
    />
  );
}
