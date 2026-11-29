import { useEffect, useState } from "react";
import { useRouter } from "next/router";

import ApiClient, { callWithToasts } from "@/components/api";
import UserLayout from "@/layouts/user";
import { Course, Module, Resource } from "@/types/api/course";
import { CourseSidebar } from "@/components/course/sidebar";
import { CourseContent } from "@/components/course/content";
import { Enrollment } from "@/types/api/enrollment";
import { addToast } from "@heroui/toast";
import { WithPagination } from "@/types/api/api";
import { useTranslation } from "next-i18next";
import { withI18n } from "@/lib/i18n";

export const getServerSideProps = withI18n("clientCourseProgress", "clientCourseContent", "clientCourseLecture", "clientCourseSidebar", "clientCourseTest");

export default function CourseProgressPage() {
  return (
    <UserLayout forceAuth={true}>
      <CourseProgressContent />
    </UserLayout>
  );
}

export const isCompleted = (resource: Resource | null, enrollment: Enrollment | null): boolean => {
  if (!resource || !enrollment) return false;
  return Boolean(enrollment.completedResources?.find(cr => cr === resource.id || (cr as any).id === resource.id));
};

export const findFirstNotCompletedResource = (course: Course, enrollment: Enrollment) => {
  return (course.modules as Module[])
    .flatMap(el => el.resources)
    .map(el => el.resource)
    .find(el => !enrollment.completedResources?.includes(el.id));
};

function CourseProgressContent() {
  const router = useRouter();
  const { t } = useTranslation("clientCourseProgress");
  const { courseId, selectedResourceId } = router.query;

  const [course, setCourse] = useState<Course | null>(null);
  const [selectedResource, setSelectedResource] = useState<Resource | null>(null);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [, forceRerender] = useState(0);
  const [canComplete, setCanComplete] = useState(false);
  const completeResource = async (resourceId: string) => {
    try {
      await ApiClient.put(`/enrollments/${enrollment?.id}/complete-resource`, true, { resourceId });
      addToast({ title: t("success"), description: t("resourceCompleted"), color: "success" });
      if (enrollment) {
        enrollment.completedResources.push(resourceId);
      }
      setSelectedResource(findFirstNotCompletedResource(course!, enrollment!) as any);
    } catch (e) {
      addToast({ title: t("error"), description: t("resourceFailed"), color: "danger" });
    }
  };
  const fetchCanComplete = async () => {
    setCanComplete(await ApiClient.get(`/enrollments/${enrollment?.id}/canComplete`, true))
  }
  const completeCourse = async () => {
      const res = callWithToasts({fun: async () => {
      await ApiClient.post(`/enrollments/${enrollment.id}/complete`, true, {})
          router.push(`/course/${courseId}/completed`)
    }})
  }
  const markAsCompleted = (resourceId: string) => {
    if (enrollment) {
      enrollment.completedResources.push(resourceId as any);
      forceRerender((prev) => prev + 1);
    }
  };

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

  useEffect(() => {
    if(course && enrollment) {
      fetchCanComplete();
    }
    if (!selectedResource && course && enrollment) {
      const idToFind = selectedResourceId || findFirstNotCompletedResource(course, enrollment)?.id;

      const findResourceInModules = (modules: Module[]): Resource | null => {
        for (const module of modules) {
          for (const resourceItem of module.resources) {
            if ((resourceItem.resource as any).id === idToFind) {
              return resourceItem.resource as any;
            }
          }
        }
        return null;
      };

      const foundResource = findResourceInModules(course.modules as Module[]);
      if (foundResource) {
        setSelectedResource(foundResource);
      }
    }
  }, [course, enrollment]);

  useEffect(() => {
    if (selectedResource?.id && selectedResource.id !== selectedResourceId) {
      router.replace({
        query: { ...router.query, selectedResourceId: selectedResource.id }
      }, undefined, { shallow: true });
    }
  }, [selectedResource]);

  if (!course || !enrollment) {
    return <div className="p-10 text-center">{t("loadingCourse")}</div>;
  }

  const sidebarWidth = navCollapsed ? "4rem" : "20rem";

  return (
    <div className="flex max-w-[100%] mx-auto px-6 py-10 gap-6">
      <CourseSidebar
        course={course}
        navCollapsed={navCollapsed}
        setNavCollapsed={setNavCollapsed}
        selectedResource={selectedResource}
        setSelectedResource={setSelectedResource}
        sidebarWidth={sidebarWidth}
        enrollment={enrollment}
      />

      <CourseContent
        selectedResource={selectedResource}
        isCompleted={isCompleted(selectedResource, enrollment)}
        navCollapsed={navCollapsed}
        onComplete={completeResource}
        onCompleteMark={markAsCompleted}
        canComplete={canComplete}
        completeCourse = {completeCourse}
        enrollment={enrollment}
      />
    </div>
  );
}
