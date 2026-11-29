import { useEffect, useState } from "react";
import { useRouter } from "next/router";

import ApiClient from "@/components/api";
import UserLayout from "@/layouts/user";
import { Course, Module, Resource } from "@/types/api/course";
import { CourseSidebar } from "@/components/course/sidebar";
import { CourseContent } from "@/components/course/content";
import { Enrollment } from "@/types/api/enrollment";
import { addToast } from "@heroui/toast";
import { WithPagination } from "@/types/api/api";
import { useTranslation } from "next-i18next";
import { withI18n } from "@/lib/i18n";

import { Button } from "@heroui/button";
import { RenderPDF } from "@/components/render-pdf"; 
export const getServerSideProps = withI18n("clientCourseProgress", "clientCourseContent", "clientCourseLecture", "clientCourseSidebar", "clientCourseTest");

export default function CourseProgressPage() {
  return (
    <UserLayout forceAuth={true}>
      <CourseProgressContent />
    </UserLayout>
  );
}


function CourseProgressContent() {
  const router = useRouter();
  const { t } = useTranslation("common");
  const { courseId, selectedResourceId } = router.query;

  const [course, setCourse] = useState<Course | null>(null);
  const [selectedResource, setSelectedResource] = useState<Resource | null>(null);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [, forceRerender] = useState(0);
  const [canComplete, setCanComplete] = useState(false);
  useEffect(() => {
    if (!courseId) return;

    const fetchEnrollment = async () => {
      try {
        const response = await ApiClient.get<WithPagination<Enrollment>>("/enrollments/my", true, {
          params: { courseId: courseId as string }
        });
        setEnrollment(response.docs[0]);
      } catch (e) {
        console.error("Failed to fetch enrollment:", e);
      }
    };

    const fetchData = async () => {
      const res = await ApiClient.get<Course>(`/courses/${courseId}`, true);
      setCourse(res);
    };

    fetchEnrollment();
    fetchData();
  }, [courseId]);


  if (!course || !enrollment) {
    return <div className="p-10 text-center">{t("loadingCourse")}</div>;
  }

  if (!enrollment.completion) {
    router.push(`/courses/${courseId}/progress`);
  }
  function handleDownload() {
    const link = document.createElement('a');
    link.href = enrollment?.completion?.certificate||'';
    link.target = '_blank'
    link.setAttribute('download', 'certificate.pdf'); 
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  return (
    <div className="flex flex-col items-center max-w-[100%] mx-auto px-6 py-10 gap-6">
      <p>{t("courseCongratulations")} ${course.name}!</p>
      <Button color={"success"} onClick={handleDownload}>{t("download")}</Button>
      <div className="bg-white mx-auto w-[80%]">
        <RenderPDF
          textColour="text-default"
          buttonsClassName="text-default"
          file={enrollment.completion?.certificate||''}
        />
      </div>
    </div>
  );
}
