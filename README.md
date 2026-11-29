# Стежка

npm workspaces: `shared` (Zod schemas and types), `server` (Express API), `web` (Next.js).

`shared` is consumed as TypeScript source with no build step: the server runs through `tsx` and vitest, and Next must list it in `transpilePackages: ['@stezhka/shared']`.
Import everything from `@stezhka/shared`.

## Server

```sh
npm install
cp server/.env.example server/.env      # optional in development
DEV_AUTH=1 npm run dev -w server        # no MONGO_DB_URI: starts a local replica set in server/.data/mongo
npm run seed -w server                  # fixture course for dev@example.com (re-run replaces it)
curl -H 'X-Dev-User: dev@example.com' localhost:4000/api/courses
npm test -w server                      # vitest + in-memory replica set
npx tsc --noEmit -p server
```

The first run downloads a MongoDB binary (cached in `~/.cache/mongodb-binaries`). Environment variables are documented in `server/.env.example`.
