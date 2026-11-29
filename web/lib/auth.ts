// Client-safe auth helpers. With NEXT_PUBLIC_DEV_AUTH=1 Auth0 is skipped entirely:
// the dev login stores an e-mail in a cookie and the API client sends it as X-Dev-User.
export const DEV_AUTH = process.env.NEXT_PUBLIC_DEV_AUTH === "1";
export const DEV_USER_COOKIE = "devUser";

export function readCookie(name: string): string | undefined {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));

  return match ? decodeURIComponent(match[1]) : undefined;
}

export function writeCookie(
  name: string,
  value: string,
  maxAgeSeconds = 31536000,
) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; samesite=lax`;
}

export const loginHref = (returnTo = "/") =>
  `${DEV_AUTH ? "/dev-login" : "/auth/login"}?returnTo=${encodeURIComponent(returnTo)}`;

export function logout() {
  if (DEV_AUTH) {
    writeCookie(DEV_USER_COOKIE, "", 0);
    window.location.href = "/";
  } else {
    window.location.href = "/auth/logout";
  }
}
