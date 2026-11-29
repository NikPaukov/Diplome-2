import { Geologica, JetBrains_Mono, Onest } from "next/font/google";

// next/font needs literal options in every call.
export const fontSans = Onest({
  subsets: ["latin", "cyrillic"],
  variable: "--font-sans",
});
export const fontHeading = Geologica({
  subsets: ["latin", "cyrillic"],
  variable: "--font-heading",
});
export const fontMono = JetBrains_Mono({
  subsets: ["latin", "cyrillic"],
  variable: "--font-mono",
});

/** Class names that define the three font variables; set on <body> in _document. */
export const fontVariables = [fontSans, fontHeading, fontMono]
  .map((font) => font.variable)
  .join(" ");
