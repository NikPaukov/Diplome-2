import { Button } from "@heroui/react";
import { useTranslation } from "next-i18next";
import NextLink from "next/link";
import { useRouter } from "next/router";
import { useState } from "react";

import DefaultLayout from "@/layouts/default";
import { BASE_URL } from "@/lib/api";
import { withI18n } from "@/lib/i18n";

export const getStaticProps = withI18n("notifications");

/**
 * Target of the link in every notification mail. Opening it changes nothing (mail scanners prefetch links);
 * the button does, with the signed token from the link and without signing in.
 */
export default function UnsubscribePage() {
  const { t } = useTranslation("notifications");
  const { query } = useRouter();
  const token = typeof query.token === "string" ? query.token : "";
  const [state, setState] = useState<
    "idle" | "busy" | "done" | "invalid" | "error"
  >("idle");

  const confirm = async () => {
    setState("busy");
    try {
      const res = await fetch(`${BASE_URL}/api/unsubscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      setState(res.ok ? "done" : res.status === 400 ? "invalid" : "error");
    } catch {
      setState("error");
    }
  };

  return (
    <DefaultLayout title={t("title")}>
      <div className="surface mx-auto flex max-w-lg flex-col gap-4 p-6 sm:p-8">
        <h1 className="text-2xl tracking-[-0.02em]">{t("title")}</h1>
        {state === "done" ? (
          <>
            <p role="status">{t("done")}</p>
            <NextLink
              className="inline-flex min-h-11 items-center self-start font-medium text-primary underline-offset-2 hover:underline"
              href="/profile"
            >
              {t("profileLink")}
            </NextLink>
          </>
        ) : !token || state === "invalid" ? (
          <p className="text-danger-600" role="alert">
            {t("invalid")}
          </p>
        ) : (
          <>
            <p>{t("question")}</p>
            {state === "error" && (
              <p className="text-danger-600" role="alert">
                {t("error")}
              </p>
            )}
            <Button
              className="self-start font-semibold"
              color="primary"
              isLoading={state === "busy"}
              onPress={confirm}
            >
              {t("confirm")}
            </Button>
          </>
        )}
      </div>
    </DefaultLayout>
  );
}
