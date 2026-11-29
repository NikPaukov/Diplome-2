import { Button } from "@heroui/react";
import { MoonIcon, SunIcon } from "lucide-react";
import { useTranslation } from "next-i18next";
import { useTheme } from "next-themes";

export function ThemeSwitcher() {
  const { resolvedTheme, setTheme } = useTheme();
  const { t } = useTranslation("common");
  const dark = resolvedTheme === "dark";

  return (
    <Button
      isIconOnly
      aria-label={t("nav.theme")}
      size="sm"
      variant="light"
      onPress={() => setTheme(dark ? "light" : "dark")}
    >
      {/* Both icons are rendered and toggled by the `dark` class, so SSR and the first client render match. */}
      <MoonIcon className="hidden dark:block" size={18} />
      <SunIcon className="dark:hidden" size={18} />
    </Button>
  );
}
