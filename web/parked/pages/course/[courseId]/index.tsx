import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { Button } from "@heroui/button";
import "react-image-lightbox/style.css";

import ImageGallery from "react-image-gallery";
import "react-image-gallery/styles/css/image-gallery.css";

import UserLayout from "@/layouts/user";
import ReadOnlyTiptap from "@/components/read-only-tiptap";
import ApiClient from "@/components/api";
import { Enrollment } from "@/types/api/enrollment";
import { WithPagination } from "@/types/api/api";
import { useTranslation } from "next-i18next";
import { withI18n } from "@/lib/i18n";

interface Course {
  id: string;
  name: string;
  media: string[];
  description: string;
  tags?: string[];
}

export const getServerSideProps = withI18n("clientCourse");

export default function CourseView() {
  return (
    <UserLayout forceAuth={true}>
      <CourseViewContent />
    </UserLayout>
  );
}

function CourseViewContent() {
  const router = useRouter();
  const { t } = useTranslation("clientCourse");
  const { courseId } = router.query;

  const [course, setCourse] = useState<Course | null>(null);
  const [loading, setLoading] = useState(true);
  const [existingEnrollment, setExistingEnrollment] = useState<Enrollment | null>(null);

  const handleEnrollment = async () => {
    await ApiClient.post("/enrollments", true, { course: courseId });
    location.reload(); 
  };

  useEffect(() => {
    if (!courseId) return;

    const fetchCourse = async () => {
      try {
        const response = await ApiClient.get(`/courses/${courseId}`, false);
        setCourse(response);
      } catch (e) {
        console.error("Failed to fetch course:", e);
      } finally {
        setLoading(false);
      }
    };

    const fetchEnrollment = async () => {
      try {
        const response = await ApiClient.get<WithPagination<Enrollment>>("/enrollments/my", true, {
          params: { courseId: courseId as string },
        });
        setExistingEnrollment(response.docs[0]);
      } catch (e) {
        console.error("Failed to fetch enrollment:", e);
      }
    };

    fetchCourse();
    fetchEnrollment();
  }, [courseId]);

  if (loading) return <div className="p-10 text-center">{t("loading")}</div>;
  if (!course) return <div className="p-10 text-center">{t("notFound")}</div>;

  const images = course.media.map((url) => ({
    original: url,
    thumbnail: url,
  }));

  return (
    <div className="max-w-[90%] mx-auto px-6 py-10 bg-content1 rounded rounded-large">
      {/* Image Gallery */}
      {images.length > 0 && (
        <div className="w-[60%] justify-self-center mb-6">
          <ImageGallery
            items={images}
            showBullets={true}
            showFullscreenButton={true}
            showPlayButton={false}
          />
        </div>
      )}

      <h1 className="font-semibold text-6xl mb-6">{course.name}</h1>

      {course.tags?.length > 0 && (
        <>
          <h2 className="font-semibold text-2xl mb-6">{t("tags")}</h2>
          <div className="mt-auto flex flex-wrap gap-4">
            {course.tags.map((tag) => (
              <div
                key={tag}
                className="px-6 py-3 mb-8 text-xl bg-secondary text-white rounded-large"
              >
                {tag}
              </div>
            ))}
          </div>
        </>
      )}

      {!existingEnrollment && (
        <Button
          className="mb-10 bg-primary-200 text-xl px-8 py-4 w-full sm:w-auto"
          size="lg"
          onClick={handleEnrollment}
        >
          {t("enroll")}
        </Button>
      )}

      {existingEnrollment && !existingEnrollment.isCompleted && (
        <Button
          className="mb-10 bg-primary-200 text-xl px-8 py-4 w-full sm:w-auto"
          onClick={() => router.push(`/course/${courseId}/progress`)}
          size="lg"
        >
          {t("continue")}
        </Button>
      )}

      {existingEnrollment && existingEnrollment.isCompleted && (
        <Button
          className="mb-10 bg-primary-200 text-xl px-8 py-4 w-full sm:w-auto"
          isDisabled={true}
          size="lg"
        >
          {t("completed")}
        </Button>
      )}

      <ReadOnlyTiptap html={course.description} />
    </div>
  );
}
