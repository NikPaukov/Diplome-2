import { NextResponse, type NextRequest } from "next/server";

import { DEV_AUTH, DEV_USER_COOKIE } from "@/lib/auth";

const LOCALES = ["uk", "en"];
// Guest routes. Everything else requires a signed-in user.
const isPublic = (path: string) =>
  path === "/" ||
  path === "/catalog" ||
  path.startsWith("/catalog/") ||
  path === "/unsubscribe" ||
  (DEV_AUTH && path === "/dev-login");

export async function middleware(request: NextRequest) {
  const { pathname, search } = new URL(request.url);
  const locale = pathname.split("/")[1];
  const hasLocale = LOCALES.includes(locale);
  const path = hasLocale ? pathname.slice(locale.length + 1) || "/" : pathname;

  // Apply the persisted UI language: Next serves the default locale (uk) on unprefixed paths.
  const cookieLocale = request.cookies.get("NEXT_LOCALE")?.value;

  if (
    !hasLocale &&
    cookieLocale &&
    cookieLocale !== "uk" &&
    LOCALES.includes(cookieLocale) &&
    !path.startsWith("/auth/")
  ) {
    return NextResponse.redirect(
      new URL(
        `/${cookieLocale}${path === "/" ? "" : path}${search}`,
        request.url,
      ),
    );
  }

  const login = (to: string) =>
    NextResponse.redirect(
      new URL(
        `${to}?returnTo=${encodeURIComponent(pathname + search)}`,
        request.url,
      ),
    );

  if (DEV_AUTH) {
    return isPublic(path) || request.cookies.has(DEV_USER_COOKIE)
      ? NextResponse.next()
      : login("/dev-login");
  }

  // Imported lazily so the Auth0 client is never constructed in DEV_AUTH mode.
  const { auth0 } = await import("@/lib/auth0");
  const response = await auth0.middleware(request);

  if (path.startsWith("/auth/") || isPublic(path)) return response;
  if (!(await auth0.getSession(request))) return login("/auth/login");

  return response;
}

export const config = {
  // Skip Next internals and static files (anything with an extension).
  matcher: ["/", "/((?!_next/static|_next/image|.*\\..*).*)"],
};
