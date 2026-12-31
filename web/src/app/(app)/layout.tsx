import { Suspense } from "react";
import { TrailRecorder } from "@/components/back-link";
import { CardLabels } from "@/components/card-labels";
import { TableSort } from "@/components/table-sort";
import { ErrorReporter } from "@/components/error-reporter";
import { AccessProvider, ViewOnlyNote } from "@/components/access";
import { Nav } from "@/components/nav";
import { PageTabs } from "@/components/page-tabs";
import { QuickNew } from "@/components/quick-new";
import { FindBox } from "@/components/find-box";
import { requireUser } from "@/lib/auth";
import { accessFor } from "@/lib/permissions";
import { appVersion, isDesktop } from "@/lib/desktop/config";
import { logout } from "../login/actions";
import { getIndustry } from "@/lib/services/industry";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const access = accessFor(user);
  const industry = await getIndustry();
  const chemicals = industry.details.includes("casNumber");
  return (
    <AccessProvider access={access}>
      <Nav user={user.name} access={access} desktop={isDesktop()} version={appVersion()} logout={logout} chemicals={chemicals} hidden={industry.tracksExpiry ? [] : ["/reports/expiry"]} />
      <Suspense>
        <TrailRecorder />
      </Suspense>
      <CardLabels />
      <TableSort />
      <ErrorReporter />
      <main className="lg:ps-16">
        {/* On wide screens: the open pages as tabs, and the "+ New" menu. */}
        <div className="sticky top-0 z-20 hidden items-end gap-3 border-b border-slate-200 bg-white px-4 pt-2 lg:flex">
          <Suspense fallback={<div className="min-w-0 flex-1" />}>
            <PageTabs />
          </Suspense>
          <FindBox chemicals={chemicals} />
          <QuickNew access={access} className="mb-1.5 shrink-0" />
        </div>
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
          <ViewOnlyNote />
          {children}
        </div>
      </main>
    </AccessProvider>
  );
}
