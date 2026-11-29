import type { GetStaticPropsContext } from "next";

import { serverSideTranslations } from "next-i18next/serverSideTranslations";

/**
 * Translations for a page: `common` plus the namespaces listed.
 * Usage: `export const getStaticProps = withI18n("profile");` (works for getServerSideProps too).
 */
export const withI18n =
  (...namespaces: string[]) =>
  async ({ locale }: Pick<GetStaticPropsContext, "locale">) => ({
    props: await serverSideTranslations(locale ?? "uk", [
      "common",
      ...namespaces,
    ]),
  });
