import { addToast } from "@heroui/react";
import { i18n } from "next-i18next";

import { ApiError, toastError } from "@/lib/api";

/** Toast for a failed action: this feature's error codes first, then the common ones. */
export function showError(e: unknown) {
  const key = `generation:errors.${e instanceof ApiError ? e.code : ""}`;

  if (e instanceof ApiError && i18n?.exists(key))
    addToast({ color: "danger", title: i18n.t(key) });
  else toastError(e);
}
