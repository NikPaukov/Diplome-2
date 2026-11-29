import type { SharingDto, Visibility } from "@stezhka/shared";

import {
  addToast,
  Button,
  Card,
  CardBody,
  Chip,
  Input,
  Radio,
  RadioGroup,
} from "@heroui/react";
import { Share2Icon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useEffect, useState } from "react";

import { showCatalogError } from "@/features/catalog/preview";
import { api } from "@/lib/api";

/** UC-13: the owner's access settings for a course. Renders nothing for a course that cannot be shared. */
export default function SharePanel({ courseId }: { courseId: string }) {
  const { t } = useTranslation("catalog");
  const [sharing, setSharing] = useState<SharingDto>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<SharingDto>(`/courses/${courseId}/sharing`, { toast: false })
      .then(setSharing)
      .catch(() => setSharing(undefined));
  }, [courseId]);

  if (!sharing || (!sharing.canShare && sharing.visibility === "private"))
    return null;

  const run = async (request: Promise<SharingDto>) => {
    setBusy(true);
    try {
      setSharing(await request);
    } catch (e) {
      showCatalogError(e);
    } finally {
      setBusy(false);
    }
  };
  const change = (visibility: Visibility) =>
    run(
      api<SharingDto>(`/courses/${courseId}/visibility`, {
        method: "PUT",
        body: { visibility },
        toast: false,
      }),
    );

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const url =
    sharing.visibility === "public"
      ? `${origin}/catalog/${courseId}`
      : sharing.visibility === "link"
        ? `${origin}/catalog/link/${sharing.shareToken}`
        : undefined;

  return (
    <div className="flex flex-col gap-3">
      <Button
        aria-controls="course-sharing"
        aria-expanded={open}
        className="self-start"
        size="sm"
        startContent={<Share2Icon aria-hidden size={16} />}
        variant="flat"
        onPress={() => setOpen(!open)}
      >
        {t("share.button")} · {t(`share.${sharing.visibility}`)}
      </Button>
      {open && (
        <Card id="course-sharing" shadow="sm">
          <CardBody className="flex flex-col gap-4 p-4">
            <RadioGroup
              isDisabled={busy}
              label={t("share.title")}
              value={sharing.visibility}
              onValueChange={(v) => change(v as Visibility)}
            >
              {(["private", "link", "public"] as const).map((v) => (
                <Radio
                  key={v}
                  isDisabled={v !== "private" && !sharing.canShare}
                  value={v}
                >
                  {t(`share.${v}`)}
                </Radio>
              ))}
            </RadioGroup>
            <p className="text-small text-default-500">{t("share.hint")}</p>
            {sharing.hiddenByAdmin && sharing.visibility === "public" && (
              <Chip
                className="h-auto whitespace-normal py-1"
                color="warning"
                variant="flat"
              >
                {t("share.hidden")}
              </Chip>
            )}
            {url && (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Input
                  isReadOnly
                  className="sm:flex-1"
                  label={t("share.linkLabel")}
                  labelPlacement="outside"
                  value={url}
                  onFocus={(e) => e.target.select()}
                />
                <div className="flex gap-2">
                  <Button
                    size="md"
                    onPress={() =>
                      navigator.clipboard
                        .writeText(url)
                        .then(() =>
                          addToast({
                            color: "success",
                            title: t("share.copied"),
                          }),
                        )
                        .catch(showCatalogError)
                    }
                  >
                    {t("share.copy")}
                  </Button>
                  {sharing.visibility === "link" && (
                    <Button
                      isDisabled={busy}
                      title={t("share.regenerateHint")}
                      variant="flat"
                      onPress={() =>
                        run(
                          api<SharingDto>(`/courses/${courseId}/share-token`, {
                            method: "POST",
                            toast: false,
                          }),
                        )
                      }
                    >
                      {t("share.regenerate")}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}
