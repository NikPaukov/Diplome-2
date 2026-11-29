import type { NextRouter } from "next/router";

import { useRouter } from "next/router";
import { createContext, useContext, useEffect, useState } from "react";

import { api, ApiError, toastError } from "@/lib/api";
import { writeCookie } from "@/lib/auth";
import { Language, UserDto, UserPatch } from "@/types/api";

type UserContextValue = {
  /** null for guests (and when the account could not be loaded). */
  user: UserDto | null;
  loading: boolean;
  update: (patch: UserPatch) => Promise<void>;
};

const UserContext = createContext<UserContextValue>({
  user: null,
  loading: true,
  update: async () => {},
});

/** Switches the UI language and remembers it in the NEXT_LOCALE cookie (read by middleware.ts). */
export function switchLocale(router: NextRouter, language: Language) {
  writeCookie("NEXT_LOCALE", language);
  if (router.locale !== language)
    router.replace(router.asPath, undefined, {
      locale: language,
      scroll: false,
    });
}

export function UserProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<UserDto | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // The server creates the user record on the first authenticated call.
    api<UserDto>("/users/me", { toast: false })
      .then(setUser)
      .catch(
        (e) =>
          !(e instanceof ApiError && e.code === "unauthenticated") &&
          toastError(e),
      )
      .finally(() => setLoading(false));
  }, []);

  // The language stored on the account wins over the one in the URL.
  useEffect(() => {
    if (user) switchLocale(router, user.language);
  }, [user?.language]);

  const update = async (patch: UserPatch) =>
    setUser(await api<UserDto>("/users/me", { method: "PATCH", body: patch }));

  return (
    <UserContext.Provider value={{ user, loading, update }}>
      {children}
    </UserContext.Provider>
  );
}

export const useUser = () => useContext(UserContext);
