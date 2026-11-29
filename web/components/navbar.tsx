import {
  Avatar,
  button,
  Dropdown,
  DropdownItem,
  DropdownMenu,
  DropdownTrigger,
  Navbar,
  NavbarBrand,
  NavbarContent,
  NavbarItem,
} from "@heroui/react";
import { useTranslation } from "next-i18next";
import NextLink from "next/link";
import { useRouter } from "next/router";

import LanguageSwitcher from "@/components/language-switcher";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { useUser } from "@/context/user";
import { loginHref, logout } from "@/lib/auth";

export default function AppNavbar() {
  const { t } = useTranslation("common");
  const { user, loading } = useUser();
  const router = useRouter();

  return (
    <Navbar maxWidth="lg">
      <NavbarBrand>
        <NextLink className="text-xl font-semibold text-foreground" href="/">
          {t("appName")}
        </NextLink>
      </NavbarBrand>
      <NavbarContent className="gap-1 sm:gap-2" justify="end">
        <NavbarItem>
          <NextLink className="px-1 text-small text-foreground" href="/catalog">
            {t("nav.catalog")}
          </NextLink>
        </NavbarItem>
        <NavbarItem>
          <LanguageSwitcher />
        </NavbarItem>
        <NavbarItem>
          <ThemeSwitcher />
        </NavbarItem>
        {!loading && user && (
          <Dropdown placement="bottom-end">
            <DropdownTrigger>
              <Avatar
                isBordered
                as="button"
                className="shrink-0"
                color="primary"
                name={user.name || user.email}
                size="sm"
                src={user.picture}
              />
            </DropdownTrigger>
            <DropdownMenu aria-label={t("nav.account")}>
              <DropdownItem
                key="me"
                isReadOnly
                className="opacity-100"
                textValue={user.email}
              >
                <p className="font-semibold">{user.name}</p>
                <p className="text-small text-default-500">{user.email}</p>
              </DropdownItem>
              <DropdownItem key="home" href="/">
                {t("nav.myCourses")}
              </DropdownItem>
              <DropdownItem key="profile" href="/profile">
                {t("nav.profile")}
              </DropdownItem>
              {user.role === "admin" ? (
                <DropdownItem key="admin" href="/admin">
                  {t("nav.admin")}
                </DropdownItem>
              ) : null}
              <DropdownItem
                key="logout"
                className="text-danger"
                color="danger"
                onPress={logout}
              >
                {t("nav.signOut")}
              </DropdownItem>
            </DropdownMenu>
          </Dropdown>
        )}
        {!loading && !user && (
          <NavbarItem>
            {/* A plain link: login is a full-page redirect, not a client-side route. */}
            <a
              className={button({
                color: "primary",
                variant: "flat",
                size: "sm",
              })}
              href={loginHref(router.asPath)}
            >
              {t("nav.signIn")}
            </a>
          </NavbarItem>
        )}
      </NavbarContent>
    </Navbar>
  );
}
