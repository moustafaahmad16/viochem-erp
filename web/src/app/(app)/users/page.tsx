import { revalidatePath } from "next/cache";
import { getCompany } from "@/lib/services/company";
import { ActionForm, Field, Select, Submit, type FormState } from "@/components/forms";
import { Badge, ButtonLink, Card, PageHeader, Table } from "@/components/ui";
import { fail, required } from "@/lib/actions";
import { getT } from "@/i18n/server";
import { hashPassword, requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { UserError } from "@/lib/services/errors";
import { setPassword } from "@/lib/services/passwords";
import { roleChoice, roleChoices, setUserRole } from "@/lib/services/roles";
import { logActivity } from "@/lib/activity";

export async function generateMetadata() {
  return { title: (await getT())("Users") };
}

async function addUser(_: FormState, fd: FormData): Promise<FormState> {
  "use server";
  await requireAdmin();
  let id: number;
  try {
    const password = required(fd, "password", "Password");
    if (password.length < 8) throw new UserError("Password must be at least 8 characters.");
    const choice = String(fd.get("role") ?? "STAFF");
    const custom = /^role:(\d+)$/.exec(choice);
    if (custom && !(await db.accessRole.findUnique({ where: { id: Number(custom[1]) } }))) throw new UserError("That role was deleted. Choose another one.");
    id = (await db.user.create({
      data: {
        name: required(fd, "name", "Name"),
        email: required(fd, "email", "Email").toLowerCase(),
        role: choice === "ADMIN" ? "ADMIN" : "STAFF",
        accessRoleId: custom ? Number(custom[1]) : null,
        passwordHash: await hashPassword(password),
      },
    })).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added user", "user", id);
  revalidatePath("/users");
  return { ok: "User added. Send them the email and password." };
}

/** For a user who forgot their password. The admin tells them the new one, and they can change it afterwards. */
async function resetPassword(id: number, _: FormState, fd: FormData): Promise<FormState> {
  "use server";
  const me = await requireAdmin();
  try {
    if (me.id === id) throw new UserError("Change your own password under Change password.");
    await setPassword(id, String(fd.get("password") ?? ""));
  } catch (e) {
    return fail(e);
  }
  await logActivity("Reset the password of user", "user", id);
  revalidatePath("/users");
  return { ok: "Password changed. Tell them the new one." };
}

async function changeRole(id: number, _: FormState, fd: FormData): Promise<FormState> {
  "use server";
  const me = await requireAdmin();
  try {
    await setUserRole(me.id, id, String(fd.get("role") ?? ""));
  } catch (e) {
    return fail(e);
  }
  await logActivity("Changed the role of user", "user", id);
  revalidatePath("/users");
  return { ok: "Role changed. It applies from their next click." };
}

async function toggleUser(id: number) {
  "use server";
  const me = await requireAdmin();
  if (me.id === id) return;
  const u = await db.user.findUniqueOrThrow({ where: { id } });
  await db.user.update({ where: { id }, data: { active: !u.active } });
  await logActivity(u.active ? "Turned off user" : "Turned on user", "user", id);
  revalidatePath("/users");
}

export default async function UsersPage() {
  const me = await requireAdmin();
  const [users, choices, t] = await Promise.all([db.user.findMany({ orderBy: { name: "asc" }, include: { accessRole: true } }), roleChoices(), getT()]);
  const options = choices.map((c) => ({ value: c.value, label: c.value.startsWith("role:") ? c.label : t(c.label) }));
  return (
    <>
      <PageHeader title={t("Users")} subtitle={t("People who can sign in to {name}", { name: (await getCompany()).name })} actions={<ButtonLink href="/users/roles" variant="secondary">{t("Roles and permissions")}</ButtonLink>} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card padded={false} className="lg:col-span-2">
          <Table head={<tr><th>{t("Name")}</th><th>{t("Email")}</th><th>{t("Role")}</th><th>{t("Added")}</th><th /></tr>}>
            {users.map((u) => (
              <tr key={u.id} className={u.active ? "" : "text-slate-400"}>
                <td>{u.name}</td>
                <td>{u.email}</td>
                <td>{u.role === "ADMIN" ? <Badge color="blue">{t("Admin")}</Badge> : u.accessRole ? <a href={`/users/roles/${u.accessRole.id}`} className="hover:underline">{u.accessRole.name}</a> : t("Staff")}</td>
                <td>{t.date(u.createdAt)}</td>
                <td className="text-end">
                  {u.id !== me.id && (
                    <div className="flex flex-col items-end gap-1">
                      <form action={toggleUser.bind(null, u.id)}>
                        <button className="text-xs text-slate-500 hover:text-slate-900">{t(u.active ? "Turn off" : "Turn on")}</button>
                      </form>
                      <details className="text-start">
                        <summary className="cursor-pointer text-end text-xs text-slate-500 hover:text-slate-900">{t("Change role")}</summary>
                        <ActionForm action={changeRole.bind(null, u.id)} className="mt-2 w-56 space-y-2">
                          <Select label={t("Role")} name="role" options={options} defaultValue={roleChoice(u)} />
                          <Submit variant="secondary">{t("Save")}</Submit>
                        </ActionForm>
                      </details>
                      <details className="text-start">
                        <summary className="cursor-pointer text-end text-xs text-slate-500 hover:text-slate-900">{t("Reset password")}</summary>
                        <ActionForm action={resetPassword.bind(null, u.id)} resetOnSuccess className="mt-2 w-56 space-y-2">
                          <Field label={t("New password")} name="password" type="text" required minLength={8} dir="ltr" hint={t("At least 8 characters")} />
                          <Submit variant="secondary">{t("Set password")}</Submit>
                        </ActionForm>
                      </details>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title={t("Add a user")}>
          <ActionForm action={addUser} resetOnSuccess>
            <Field label={t("Name")} name="name" required />
            <Field label={t("Email")} name="email" type="email" required />
            <Field label={t("Password")} name="password" type="text" required hint={t("At least 8 characters")} />
            <Select label={t("Role")} name="role" options={options} hint={t("Admin can do everything, including users and settings. Staff can do everything but the accounting books and settings.")} />
            <Submit>{t("Add user")}</Submit>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
