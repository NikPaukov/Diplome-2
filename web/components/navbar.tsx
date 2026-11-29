import {
  Avatar,
  button,
  Dropdown,
  DropdownItem,
  DropdownMenu,
  DropdownTrigger,
} from "@heroui/react";
import { useTranslation } from "next-i18next";
import NextLink from "next/link";
import { useRouter } from "next/router";

import { Blaze } from "@/components/blaze";
import LanguageSwitcher from "@/components/language-switcher";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { useUser } from "@/context/user";
import { loginHref, logout } from "@/lib/auth";

function NavLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <NextLink
      aria-current={active ? "page" : undefined}
      className={`inline-flex min-h-11 items-center border-b-2 ${
        active
          ? "border-primary text-foreground"
          : "border-transparent text-default-500 hover:text-foreground"
      }`}
      href={href}
    >
      {children}
    </NextLink>
  );
}

// Plain markup rather than HeroUI's Navbar: the design wraps the links onto a second row on phones,
// which the fixed-height Navbar cannot do.
export default function AppNavbar() {
  const { t } = useTranslation("common");
  const { user, loading } = useUser();
  const router = useRouter();
  const path = router.pathname;

  return (
    <header className="border-b border-divider bg-background">
      <div className="mx-auto flex max-w-page flex-wrap items-center gap-x-8 gap-y-1 px-4 py-2.5 sm:px-6 sm:py-3">
        <NextLink
          className="flex min-h-11 items-center gap-2.5 rounded-small text-foreground"
          href="/"
        >
          <Blaze height={28} />
          <span className="font-heading text-[1.375rem] font-bold tracking-[-0.01em]">
            {t("appName")}
          </span>
        </NextLink>
        <nav
          aria-label={t("nav.main")}
          className="order-last flex w-full gap-6 font-medium sm:order-none sm:w-auto sm:flex-1"
        >
          {user && (
            <NavLink
              active={path === "/" || path.startsWith("/courses")}
              href="/"
            >
              {t("nav.myCourses")}
            </NavLink>
          )}
          <NavLink active={path.startsWith("/catalog")} href="/catalog">
            {t("nav.catalog")}
          </NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <LanguageSwitcher />
          <ThemeSwitcher />
          {!loading && user && (
            <Dropdown placement="bottom-end">
              <DropdownTrigger>
                <Avatar
                  aria-label={t("nav.account")}
                  as="button"
                  className="h-11 w-11 shrink-0 bg-primary font-heading text-[0.9375rem] font-semibold text-primary-foreground"
                  name={user.name || user.email}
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
                  className="text-danger-600"
                  color="danger"
                  onPress={logout}
                >
                  {t("nav.signOut")}
                </DropdownItem>
              </DropdownMenu>
            </Dropdown>
          )}
          {!loading && !user && (
            // A plain link: login is a full-page redirect, not a client-side route.
            <a
              // Secondary: the page's own call to action is the primary one.
              className={button({
                variant: "bordered",
                className: "bg-content1 font-medium",
              })}
              href={loginHref(router.asPath)}
            >
              {t("nav.signIn")}
            </a>
          )}
        </div>
      </div>
    </header>
  );
}
