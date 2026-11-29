import { Spinner } from "@heroui/react";
import { useTranslation } from "next-i18next";
import Head from "next/head";

import AppNavbar from "@/components/navbar";
import { useUser } from "@/context/user";

type Props = {
  children: React.ReactNode;
  title?: string;
  /** Render children only for a signed-in user (middleware already redirects guests). */
  requireUser?: boolean;
};

export default function DefaultLayout({ children, title, requireUser }: Props) {
  const { t } = useTranslation("common");
  const { user, loading } = useUser();

  return (
    <div className="flex min-h-screen flex-col">
      <Head>
        <title>{title ? `${title} · ${t("appName")}` : t("appName")}</title>
        <meta content={t("appDescription")} name="description" />
        <link href="/favicon.ico" rel="icon" />
      </Head>
      <AppNavbar />
      <main className="mx-auto w-full max-w-page flex-grow px-4 pb-16 pt-8 sm:px-6 sm:pt-10">
        {requireUser && loading && (
          <div className="flex justify-center py-16">
            <Spinner size="lg" />
          </div>
        )}
        {requireUser && !loading && !user && (
          <p className="py-16 text-center text-default-500">
            {t("errors.noAccount")}
          </p>
        )}
        {(!requireUser || user) && children}
      </main>
    </div>
  );
}
