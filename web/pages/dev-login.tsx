import type { GetStaticPropsContext } from "next";

import { Button, Input } from "@heroui/react";
import { useTranslation } from "next-i18next";
import { useRouter } from "next/router";
import { FormEvent, useState } from "react";

import { field } from "@/components/field";
import DefaultLayout from "@/layouts/default";
import { DEV_AUTH, DEV_USER_COOKIE, writeCookie } from "@/lib/auth";
import { withI18n } from "@/lib/i18n";

// Exists only with NEXT_PUBLIC_DEV_AUTH=1; the server must run with DEV_AUTH=1 as well.
export const getStaticProps = (ctx: GetStaticPropsContext) =>
  DEV_AUTH ? withI18n()(ctx) : { notFound: true as const };

export default function DevLoginPage() {
  const { t } = useTranslation("common");
  const router = useRouter();
  const [email, setEmail] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    writeCookie(DEV_USER_COOKIE, email.trim().toLowerCase());
    const returnTo = router.query.returnTo;

    // Full reload so the user context is fetched again; only same-origin paths are followed.
    window.location.href =
      typeof returnTo === "string" && /^\/(?!\/)/.test(returnTo)
        ? returnTo
        : "/";
  };

  return (
    <DefaultLayout title={t("devLogin.title")}>
      <div className="surface mx-auto max-w-sm p-5 sm:p-8">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <h1 className="text-2xl tracking-[-0.02em]">{t("devLogin.title")}</h1>
          <p className="text-small text-default-500">{t("devLogin.hint")}</p>
          <Input
            {...field}
            isRequired
            label={t("devLogin.email")}
            type="email"
            value={email}
            onValueChange={setEmail}
          />
          <Button className="font-semibold" color="primary" type="submit">
            {t("devLogin.submit")}
          </Button>
        </form>
      </div>
    </DefaultLayout>
  );
}
