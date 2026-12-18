import { Card, PageHeader } from "@/components/ui";
import { getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/auth";
import { STAFF_PERMISSIONS } from "@/lib/permissions";
import { addRole } from "../actions";
import { RoleForm } from "../role-form";

export async function generateMetadata() {
  return { title: (await getT())("New role") };
}

export default async function NewRolePage() {
  await requireAdmin();
  const t = await getT();
  return (
    <>
      <PageHeader title={t("New role")} subtitle={t("It starts with what standard Staff can do. Untick what this role shouldn't have, and tick anything more.")} back={{ href: "/users/roles", label: t("Roles and permissions") }} />
      <Card>
        <RoleForm action={addRole} role={{ name: "", description: null, permissions: STAFF_PERMISSIONS }} submit={t("Add role")} />
      </Card>
    </>
  );
}
