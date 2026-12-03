import type { SharingDto, Visibility } from "@stezhka/shared";

import {
  addToast,
  Button,
  Card,
  CardBody,
  Input,
  Radio,
  RadioGroup,
} from "@heroui/react";
import { Share2Icon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useEffect, useState } from "react";

import { field, radio } from "@/components/field";
import { showCatalogError } from "@/features/catalog/preview";
import { api } from "@/lib/api";

/**
 * UC-13: the owner's access settings for a course. Renders nothing for a course that cannot be shared. Lays out as
 * two items of the parent's wrapping flex row: the button, and the settings card on a line of its own.
 */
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
    <div className="contents">
      <Button
        aria-controls="course-sharing"
        aria-expanded={open}
        className="bg-content1"
        startContent={<Share2Icon aria-hidden size={16} />}
        variant="bordered"
        onPress={() => setOpen(!open)}
      >
        {t("share.button")} · {t(`share.${sharing.visibility}`)}
      </Button>
      {open && (
        <Card className="surface basis-full" id="course-sharing" shadow="none">
          <CardBody className="flex flex-col gap-4 p-5">
            <RadioGroup
              isDisabled={busy}
              label={t("share.title")}
              value={sharing.visibility}
              onValueChange={(v) => change(v as Visibility)}
            >
              {(["private", "link", "public"] as const).map((v) => (
                <Radio
                  key={v}
                  classNames={radio}
                  isDisabled={v !== "private" && !sharing.canShare}
                  value={v}
                >
                  {t(`share.${v}`)}
                </Radio>
              ))}
            </RadioGroup>
            <p className="text-small text-default-500">{t("share.hint")}</p>
            {sharing.hiddenByAdmin && sharing.visibility === "public" && (
              <p className="rounded-medium bg-blaze-tint px-4 py-3 text-small text-blaze-ink">
                {t("share.hidden")}
              </p>
            )}
            {url && (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Input
                  {...field}
                  isReadOnly
                  className="sm:flex-1"
                  label={t("share.linkLabel")}
                  labelPlacement="outside"
                  value={url}
                  onFocus={(e) => e.target.select()}
                />
                <div className="flex gap-2">
                  <Button
                    variant="bordered"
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
                      variant="bordered"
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
