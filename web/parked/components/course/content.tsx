import { useTranslation } from "next-i18next";
import { Resource } from "@/types/api/course";
import { LectureViewer } from "@/components/course/lecture-view";
import { VideoViewer } from "@/components/course/video-view";
import { TestViewer } from "@/components/course/test-view";
import { Enrollment } from "@/types/api/enrollment";
import { Button } from "@heroui/button";

export function CourseContent({
                                selectedResource,
                                navCollapsed,
                                isCompleted,
                                onComplete,
                                onCompleteMark,
                                canComplete,
                                completeCourse,
                                enrollment
                              }: {
  selectedResource: Resource | null;
  navCollapsed: boolean;
  isCompleted: boolean;
  onComplete: (resourceId: string) => void;
  onCompleteMark: (resourceId: string) => void;
  canComplete: boolean;
  completeCourse: any,
  enrollment: Enrollment;
}) {
  const { t } = useTranslation("clientCourseContent");

  const renderResource = () => {
    if (!selectedResource)
      return (
        <p className="text-default-500">
          {t("selectResource")}
        </p>
      );

    switch (selectedResource.type) {
      case "LectureResource":
        return <LectureViewer resource={selectedResource as any} />;
      case "VideoResource":
        return <VideoViewer resource={selectedResource as any} />;
      case "TestResource":
        return (
          <TestViewer
            resource={selectedResource as any}
            enrollment={enrollment}
            onComplete={onCompleteMark}
          />
        );
      case "AssignmentResource":
        return <div>📄 {t("assignment")}: {selectedResource.name}</div>;
      default:
        return <div>{t("unknown")}: {selectedResource.name}</div>;
    }
  };

  return (
    <div
      style={{ maxWidth: `calc(100% - ${navCollapsed ? "4rem" : "16rem"})` }}
      className="flex-1 max-w-auto bg-content1 rounded-lg flex-grow p-6 transition-all duration-300 ease-in-out"
    >
      <div className="w-full flex flex-row justify-between">
        <h2 className="text-xl font-semibold mb-4">{t("resource")}</h2>
     <div className="flex gap-4">
        {canComplete && (
          <Button color="success" onClick={completeCourse}>
            {t("completeCourse")}
          </Button>
        )}
        {isCompleted && (
          <Button disabled isDisabled color="success">
            {t("completed")}
          </Button>
        )}
        {!isCompleted && ["LectureResource", "VideoResource"].includes(selectedResource?.type || "") && (
          <Button onClick={() => onComplete(selectedResource?.id)} color="success">
            {t("complete")}
          </Button>
        )}
     </div>
      </div>
      {renderResource()}
    </div>
  );
}
