# web

Next.js 15 (pages router) + HeroUI + next-i18next client of Stezhka.

```bash
cp .env.example .env.local          # NEXT_PUBLIC_DEV_AUTH=1 skips Auth0 (server needs DEV_AUTH=1 too)
npm install                         # at the repo root
npm run dev -w web                  # http://localhost:3000, API at NEXT_PUBLIC_API_URL
npx tsc --noEmit -p web && npm run lint -w web && npm test -w web && npm run build -w web
```

- New page: `pages/<route>.tsx` with `export const getStaticProps = withI18n("<ns>")` (from `lib/i18n.ts`);
  strings go to `public/locales/{uk,en}/<ns>.json`. `common` is always loaded.
- API calls: `api()` / `streamEvents()` from `lib/api.ts`. User: `useUser()` from `context/user.tsx`.
- Guest routes are listed in `middleware.ts`; everything else requires sign-in.
- `parked/` holds the old course viewer (pages, components, locales). It is excluded from the build,
  type-check and lint and does not compile against the new types — raw material only.
