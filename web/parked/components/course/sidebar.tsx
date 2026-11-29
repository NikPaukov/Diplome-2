import { Course, Module, Resource } from "@/types/api/course";
import {
  AssignmentIcon, CheckmarkIcon,
  LectureIcon,
  TestIcon,
  VideoIcon
} from "@/components/icons";
import { Enrollment } from "@/types/api/enrollment";
import { isCompleted } from "@/pages/course/[courseId]/progress";
import { useTranslation } from "next-i18next";

export function CourseSidebar({
                                course,
                                navCollapsed,
                                setNavCollapsed,
                                selectedResource,
                                setSelectedResource,
                                sidebarWidth,
                                enrollment
                              }: {
  course: Course;
  navCollapsed: boolean;
  setNavCollapsed: (val: boolean) => void;
  selectedResource: Resource | null;
  setSelectedResource: (res: Resource) => void;
  sidebarWidth: string;
  enrollment: Enrollment;
}) {
  const { t } = useTranslation("clientCourseSidebar");

  return (
    <div
      className="rounded-lg overflow-y-auto transition-all duration-300 ease-in-out bg-content1"
      style={{ width: sidebarWidth, minWidth: sidebarWidth }}
    >
      {navCollapsed ? (
        <div className="flex justify-center mt-2">
          <button
            className="text-xl text-white p-2 rounded-large"
            onClick={() => setNavCollapsed(false)}
            aria-label={t("expand")}
          >
            ⭢️
          </button>
        </div>
      ) : (
        <div className="p-4">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-xl font-semibold">{t("modules")}</h2>
            <button
              className="text-sm text-white px-2 py-1 rounded bg-default-400"
              onClick={() => setNavCollapsed(true)}
            >
              {t("collapse")}
            </button>
          </div>
          <ul className="space-y-4">
            {(course.modules as Module[])?.map((mod: Module) => (
              <li key={mod.id}>
                <h3 className="font-medium text-md mb-2">{mod.name}</h3>
                <ul className="pl-4 space-y-2">
                  {(mod.resources as any as { resource: Resource }[])?.map(
                    (res) => (
                      <li
                        key={res.resource.id}
                        className={`cursor-pointer px-3 py-1 flex flex-row gap-2 justify-between items-center rounded hover:bg-background ${
                          selectedResource?.id === res.resource.id
                            ? "bg-primary-200 text-white"
                            : ""
                        }`}
                        onClick={() => setSelectedResource(res.resource)}
                      >
                        <div className="flex flex-roww gap-2">
                          {res.resource.type === "LectureResource" && (
                            <LectureIcon className="fill-foreground w-4 h-4" />
                          )}
                          {res.resource.type === "VideoResource" && (
                            <VideoIcon className="fill-foreground w-4 h-4" />
                          )}
                          {res.resource.type === "TestResource" && (
                            <TestIcon className="fill-foreground w-4 h-4" />
                          )}
                          {res.resource.type === "AssignmentResource" && (
                            <AssignmentIcon className="fill-foreground w-4 h-4" />
                          )}
                          {res.resource.name}
                        </div>
                        {isCompleted(res.resource, enrollment) && <CheckmarkIcon className="fill-success w-6 h-6" />}
                      </li>
                    )
                  )}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
