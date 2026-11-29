const { i18n } = require("./next-i18next.config");

/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  i18n,
  transpilePackages: ["@stezhka/shared"],
  // Lint runs as its own step (`npm run lint -w web`).
  eslint: { ignoreDuringBuilds: true },
};
