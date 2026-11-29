import { Button } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { useRouter } from "next/router";

import { switchLocale, useUser } from "@/context/user";
import { Language } from "@/types/api";

export default function LanguageSwitcher() {
  const router = useRouter();
  const { t } = useTranslation("common");
  const { user, update } = useUser();
  const other: Language = router.locale === "en" ? "uk" : "en";

  return (
    <Button
      aria-label={t("nav.language")}
      className="min-w-0 px-3 font-medium"
      variant="bordered"
      // Signed in: the account setting is the source of truth; the user context applies it.
      onPress={() =>
        user
          ? update({ language: other }).catch(() => {})
          : switchLocale(router, other)
      }
    >
      {t(`languages.short.${other}`)}
    </Button>
  );
}
