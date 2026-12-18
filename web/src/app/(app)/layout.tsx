import { Suspense } from "react";
import { TrailRecorder } from "@/components/back-link";
import { CardLabels } from "@/components/card-labels";
import { ErrorReporter } from "@/components/error-reporter";
import { Nav } from "@/components/nav";
import { PageTabs } from "@/components/page-tabs";
import { QuickNew } from "@/components/quick-new";
import { FindBox } from "@/components/find-box";
import { AskVio } from "@/components/ask-vio";
import { canUseVio } from "@/lib/vio/vio";
import { requireUser } from "@/lib/auth";
import { appVersion, isDesktop } from "@/lib/desktop/config";
import { logout } from "../login/actions";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  return (
    <div>
      <Nav user={user.name} isAdmin={user.role === "ADMIN"} desktop={isDesktop()} version={appVersion()} logout={logout} />
      <Suspense>
        <TrailRecorder />
      </Suspense>
      <CardLabels />
      <ErrorReporter />
      {canUseVio(user) && <AskVio />}
      <main className="lg:ps-16">
        {/* On wide screens: the open pages as tabs, and the "+ New" menu. */}
        <div className="sticky top-0 z-20 hidden items-end gap-3 border-b border-slate-200 bg-white px-4 pt-2 lg:flex">
          <Suspense fallback={<div className="min-w-0 flex-1" />}>
            <PageTabs />
          </Suspense>
          <FindBox />
          <QuickNew isAdmin={user.role === "ADMIN"} className="mb-1.5 shrink-0" />
        </div>
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">{children}</div>
      </main>
    </div>
  );
}
