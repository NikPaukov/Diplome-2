import type { CoursePreviewDto } from "@stezhka/shared";
import type { GetServerSideProps } from "next";

import { fetchPublic, PreviewPage } from "@/features/catalog/preview";
import { withI18n } from "@/lib/i18n";

type Props = { preview: CoursePreviewDto | null; token: string };

/** A course shared by link (FR-32): same preview as the catalogue, not indexed. */
export const getServerSideProps: GetServerSideProps<Props> = async (ctx) => {
  const token = String(ctx.params?.token);
  const preview = await fetchPublic<CoursePreviewDto>(
    `/shared/${encodeURIComponent(token)}`,
  );

  if (!preview) ctx.res.statusCode = 404;

  return {
    props: { ...(await withI18n("catalog")(ctx)).props, preview, token },
  };
};

export default function SharedCoursePage({ preview, token }: Props) {
  return (
    <PreviewPage
      shared
      joinPath={`/shared/${encodeURIComponent(token)}/join`}
      preview={preview}
    />
  );
}
