"use client";

import { createContext, useContext, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Eye } from "lucide-react";
import { useT } from "@/i18n/client";
import { ADMIN_ACCESS, canEditPath, canOpen, type Access } from "@/lib/permissions";

// Outside the signed-in pages (login, print) there is no provider, and nothing is view only.
const AccessContext = createContext<Access>(ADMIN_ACCESS);

/** Hands the signed-in person's permissions to the forms and buttons on every page. */
export function AccessProvider({ access, children }: { access: Access; children: ReactNode }) {
  return <AccessContext.Provider value={access}>{children}</AccessContext.Provider>;
}

export const useAccess = () => useContext(AccessContext);

/**
 * True on a page this person may open but not change: forms show what is there, with their fields
 * locked and no Save buttons. The actions refuse anyway; this only saves them a useless click.
 */
export function useViewOnly() {
  const access = useContext(AccessContext);
  const path = usePathname();
  return !canEditPath(access, path ?? "/");
}

/** A quiet line at the top of a view-only page, so nobody hunts for a Save button. */
export function ViewOnlyNote() {
  const viewOnly = useViewOnly();
  const access = useAccess();
  const path = usePathname() ?? "/";
  const t = useT();
  // Not on a page they can't open at all: that one says "No access" instead.
  if (!viewOnly || !canOpen(access, path)) return null;
  return (
    <p className="mb-4 flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600">
      <Eye className="h-4 w-4 shrink-0" strokeWidth={1.75} />
      {t("View only: your role can look at this page but not change it.")}
    </p>
  );
}
