import { notFound } from "next/navigation";
import { ActionForm, Submit } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { parsePermissions } from "@/lib/permissions";
import { removeRole, saveRole } from "../actions";
import { RoleForm } from "../role-form";

export async function generateMetadata({ params }: PageProps<"/users/roles/[id]">) {
  const role = await db.accessRole.findUnique({ where: { id: Number((await params).id) || 0 } });
  return { title: role?.name ?? (await getT())("Roles and permissions") };
}

export default async function RolePage({ params }: PageProps<"/users/roles/[id]">) {
  await requireAdmin();
  const id = Number((await params).id);
  const role = Number.isInteger(id) ? await db.accessRole.findUnique({ where: { id }, include: { users: { orderBy: { name: "asc" } } } }) : null;
  if (!role) notFound();
  const t = await getT();
  return (
    <>
      <PageHeader title={role.name} subtitle={role.description ?? undefined} back={{ href: "/users/roles", label: t("Roles and permissions") }} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <RoleForm action={saveRole.bind(null, role.id)} role={{ name: role.name, description: role.description, permissions: parsePermissions(role.permissions) }} submit={t("Save")} />
        </Card>
        <div className="space-y-6">
          <Card title={t("People with this role")}>
            {role.users.length ? (
              <ul className="space-y-1 text-sm">
                {role.users.map((u) => (
                  <li key={u.id} className={u.active ? "" : "text-slate-400"}>{u.name} <span className="text-xs text-slate-500">{u.email}</span></li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">{t("Nobody yet. Give someone this role on the Users page.")}</p>
            )}
          </Card>
          <Card title={t("Delete role")}>
            <ActionForm action={removeRole.bind(null, role.id)}>
              <p className="text-sm text-slate-600">{t("Anyone with this role goes back to standard Staff.")}</p>
              <Submit variant="danger" confirm={t("Delete the role {name}?", { name: role.name })}>{t("Delete role")}</Submit>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
