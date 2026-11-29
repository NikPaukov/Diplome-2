const path = require("path");

module.exports = {
  i18n: {
    defaultLocale: "uk",
    locales: ["uk", "en"],
    // The NEXT_LOCALE cookie is applied by middleware.ts.
    localeDetection: false,
  },
  localePath: path.resolve(__dirname, "public/locales"),
  showSupportNotice: false,
};
