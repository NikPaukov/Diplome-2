import { RenderPDF } from "@/components/render-pdf";
import ReadOnlyEditor from "@/components/read-only-tiptap";
import { Resource } from "@/types/api/course";
import { useTranslation } from "next-i18next";
import { Button } from "@heroui/button";

export function LectureViewer({
                                resource
                              }: {
  resource: Omit<Resource, "details"> & {
    details: { text?: string; pdfFile?: string };
  };
}) {
  const { t } = useTranslation("clientCourseLecture");
  const getData = () => {
    if (resource.details?.text) {
      return <ReadOnlyEditor html={resource.details.text} />;
    }

    if (resource.details?.pdfFile) {
      return (
        <div>
          <RenderPDF
            buttonsClassName="text-black"
            textColour="text-foreground"
            file={resource.details.pdfFile}
          />
        </div>
      );
    }

    return <p className="text-default-500">{t("noContent")}</p>;
  };
  const downloadFile = async (url: string, filename: string)=> {
    const response = await fetch(url);
    const blob = await response.blob();

    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
  return (
    <>
      {(resource.details.resources?.length || undefined) && (
        <div className="flex mt-6 flex-col w-[90%] items-center">
          <p className={"text-xl mx-auto mb-6"}>{t("resources")}</p>
          <div className="flex flex-col w-full gap-2">
            {resource.details.resources.map((el: { url: string, name: string }) => (
              <div className={"w-full flex flex-row bg-default-300 p-1 py-4 rounded-medium justify-between items-center"} key={el.url}>
                  <p className={"ml-4"}>{el.name}</p>
                <Button onClick={()=>downloadFile(el.url, el.name)} className={"mr-4"}>{t("download")}</Button>
              </div>

            ))}
          </div>
        </div>
      )}
      {getData()}
    </>
  );
}
