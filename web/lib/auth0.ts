import { Auth0Client } from "@auth0/nextjs-auth0/server";

// Domain, client id/secret, secret and APP_BASE_URL are read from AUTH0_* env by the SDK.
// v4 does not pick up audience and scope from env, so they are passed explicitly.
export const auth0 = new Auth0Client({
  authorizationParameters: {
    audience: process.env.AUTH0_AUDIENCE,
    scope: process.env.AUTH0_SCOPE || "openid profile email offline_access",
  },
});
