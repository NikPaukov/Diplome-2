import type { AppProps } from "next/app";

import { HeroUIProvider, ToastProvider } from "@heroui/react";
import { appWithTranslation } from "next-i18next";
import { ThemeProvider } from "next-themes";
import { useRouter } from "next/router";

// next/font CSS is only bundled when imported from _app; _document applies the class.
import "@/config/fonts";
import "@/styles/globals.css";
import { UserProvider } from "@/context/user";

function App({ Component, pageProps }: AppProps) {
  const router = useRouter();

  return (
    <HeroUIProvider
      locale={router.locale === "en" ? "en-US" : "uk-UA"}
      navigate={router.push}
      reducedMotion="user"
    >
      <ThemeProvider attribute="class" defaultTheme="system">
        <ToastProvider placement="top-center" />
        <UserProvider>
          <Component {...pageProps} />
        </UserProvider>
      </ThemeProvider>
    </HeroUIProvider>
  );
}

export default appWithTranslation(App);
