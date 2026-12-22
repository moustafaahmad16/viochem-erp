import { ButtonLink, Card, PageHeader, RowLink, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { AREAS, HIDE_MONEY, STAFF_PERMISSIONS, edit, parsePermissions, view } from "@/lib/permissions";

export async function generateMetadata() {
  return { title: (await getT())("Roles and permissions") };
}

/** What a role covers, in a few words: how many pages it opens and changes. */
function summary(perms: string[], t: Awaited<ReturnType<typeof getT>>) {
  const opens = AREAS.filter((a) => perms.includes(view(a.key))).length;
  const changes = AREAS.filter((a) => perms.includes(edit(a.key))).length;
  const text = t("Opens {opens} of {all} pages, changes {changes}", { opens, all: AREAS.length, changes });
  return perms.includes(HIDE_MONEY) ? `${text} · ${t("Hides all money")}` : text;
}

export default async function RolesPage() {
  await requireAdmin();
  const [roles, staffCount, adminCount, t] = await Promise.all([
    db.accessRole.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { users: true } } } }),
    db.user.count({ where: { role: "STAFF", accessRoleId: null } }),
    db.user.count({ where: { role: "ADMIN" } }),
    getT(),
  ]);
  return (
    <>
      <PageHeader
        title={t("Roles and permissions")}
        subtitle={t("What each person may open and change. Give someone a role on the Users page.")}
        back={{ href: "/users", label: t("Users") }}
        actions={<ButtonLink href="/users/roles/new">{t("New role")}</ButtonLink>}
      />
      <Card padded={false}>
        <Table head={<tr><th>{t("Role")}</th><th>{t("What it can do")}</th><th className="num">{t("Users")}</th></tr>}>
          <tr>
            <td className="font-medium">{t("Admin")}</td>
            <td className="text-slate-600">{t("Everything, including users, roles and settings")}</td>
            <td className="num">{adminCount}</td>
          </tr>
          <tr>
            <td className="font-medium">{t("Staff")}</td>
            <td className="text-slate-600">{summary(STAFF_PERMISSIONS, t)} · {t("built in: everything but the accounting books and settings")}</td>
            <td className="num">{staffCount}</td>
          </tr>
          {roles.map((r) => (
            <tr key={r.id}>
              <td><RowLink href={`/users/roles/${r.id}`}>{r.name}</RowLink>{r.description && <div className="text-xs text-slate-500">{r.description}</div>}</td>
              <td className="text-slate-600">{summary(parsePermissions(r.permissions), t)}</td>
              <td className="num">{r._count.users}</td>
            </tr>
          ))}
        </Table>
      </Card>
      {roles.length === 0 && <p className="mt-4 text-sm text-slate-500">{t("No custom roles yet. Make one for each kind of job, such as Sales, Accountant or Warehouse, and tick what it may do.")}</p>}
    </>
  );
}
