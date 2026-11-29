import { Head, Html, Main, NextScript } from "next/document";

import { fontSans } from "@/config/fonts";

export default function Document() {
  return (
    <Html suppressHydrationWarning>
      <Head />
      <body
        className={`min-h-screen bg-background font-sans text-foreground antialiased ${fontSans.variable}`}
      >
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
