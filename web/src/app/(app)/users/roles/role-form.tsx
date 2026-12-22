"use client";

import { useState } from "react";
import { ActionForm, Field, Submit, TextArea, type FormState } from "@/components/forms";
import { useT } from "@/i18n/client";
import { AREAS, HIDE_MONEY, SECTIONS, SPECIALS, editable, edit, view } from "@/lib/permissions";

/**
 * A role's name and what it may do: a row for each page, with View and Change ticks, then the special steps.
 * Ticking Change ticks View too, since nobody changes what they can't see; unticking View clears Change.
 */
export function RoleForm({ action, role, submit }: { action: (s: FormState, fd: FormData) => Promise<FormState>; role: { name: string; description: string | null; permissions: string[] }; submit: string }) {
  const t = useT();
  const [perms, setPerms] = useState(() => new Set(role.permissions));
  const has = (p: string) => perms.has(p);
  const set = (changes: Record<string, boolean>) =>
    setPerms((old) => {
      const next = new Set(old);
      for (const [p, on] of Object.entries(changes)) {
        if (on) next.add(p);
        else next.delete(p);
      }
      return next;
    });
  // "Hide all money" closes the pages that are only about money: their ticks clear and lock while it is on.
  const hides = has(HIDE_MONEY);
  const locked = (a: (typeof AREAS)[number]) => hides && !!a.money;
  const toggleSpecial = (key: string, on: boolean) =>
    set(key === HIDE_MONEY && on ? { [key]: true, ...Object.fromEntries(AREAS.filter((a) => a.money).flatMap((a) => [[view(a.key), false], [edit(a.key), false]])) } : { [key]: on });
  const toggleView = (area: string, on: boolean) => set(on ? { [view(area)]: true } : { [view(area)]: false, [edit(area)]: false });
  const toggleEdit = (area: string, on: boolean) => set(on ? { [view(area)]: true, [edit(area)]: true } : { [edit(area)]: false });
  const sectionAll = (section: string, level: "view" | "edit", on: boolean) => {
    const changes: Record<string, boolean> = {};
    for (const a of AREAS.filter((a) => a.section === section && !locked(a))) {
      if (level === "view") Object.assign(changes, on ? { [view(a.key)]: true } : { [view(a.key)]: false, [edit(a.key)]: false });
      else if (editable(a)) Object.assign(changes, on ? { [view(a.key)]: true, [edit(a.key)]: true } : { [edit(a.key)]: false });
    }
    set(changes);
  };

  return (
    <ActionForm action={action} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("Role name")} name="name" defaultValue={role.name} required hint={t("Such as Sales, Accountant or Warehouse")} />
        <TextArea label={t("Description")} name="description" defaultValue={role.description ?? ""} rows={2} hint={t("Optional: who this role is for")} />
      </div>

      {[...perms].map((p) => (
        <input key={p} type="hidden" name="perm" value={p} />
      ))}

      <div className="overflow-hidden rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-2 text-start font-semibold">{t("Page")}</th>
              <th className="w-24 px-3 py-2 text-center font-semibold">{t("Can open")}</th>
              <th className="w-24 px-3 py-2 text-center font-semibold">{t("Can change")}</th>
            </tr>
          </thead>
          {SECTIONS.map((section) => {
            const areas = AREAS.filter((a) => a.section === section);
            const open = areas.filter((a) => !locked(a));
            const allView = open.length > 0 && open.every((a) => has(view(a.key)));
            const editables = open.filter(editable);
            const allEdit = editables.length > 0 && editables.every((a) => has(edit(a.key)));
            return (
              <tbody key={section} className="border-t border-slate-200">
                <tr className="bg-brand-50/40">
                  <th className="px-3 py-1.5 text-start text-xs font-semibold uppercase tracking-wider text-brand-900/60">{t(section)}</th>
                  <td className="px-3 py-1.5 text-center">
                    <input type="checkbox" aria-label={t("Open all of {section}", { section: t(section) })} checked={allView} disabled={open.length === 0} onChange={(e) => sectionAll(section, "view", e.target.checked)} />
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    {editables.length > 0 && <input type="checkbox" aria-label={t("Change all of {section}", { section: t(section) })} checked={allEdit} onChange={(e) => sectionAll(section, "edit", e.target.checked)} />}
                  </td>
                </tr>
                {areas.map((a) => (
                  <tr key={a.key} className="border-t border-slate-100">
                    <td className={`px-3 py-1.5 ps-6 ${locked(a) ? "text-slate-400" : "text-slate-700"}`}>
                      {t(a.label)}
                      {locked(a) && <span className="ms-2 text-xs">{t("Closed: this role hides money")}</span>}
                    </td>
                    <td className="px-3 py-1.5 text-center">
                      <input type="checkbox" aria-label={`${t(a.label)}: ${t("Can open")}`} checked={has(view(a.key))} disabled={locked(a)} onChange={(e) => toggleView(a.key, e.target.checked)} />
                    </td>
                    <td className="px-3 py-1.5 text-center">
                      {locked(a) ? null : editable(a) ? (
                        <input type="checkbox" aria-label={`${t(a.label)}: ${t("Can change")}`} checked={has(edit(a.key))} onChange={(e) => toggleEdit(a.key, e.target.checked)} />
                      ) : (
                        <span className="text-xs text-slate-400">{t("Report only")}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>

      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold text-slate-800">{t("Special permissions")}</legend>
        {SPECIALS.map((sp) => (
          <label key={sp.key} className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" className="mt-0.5" checked={has(sp.key)} onChange={(e) => toggleSpecial(sp.key, e.target.checked)} />
            <span>
              <span className="font-medium text-slate-800">{t(sp.label)}</span>
              <span className="block text-xs text-slate-500">{t(sp.hint)}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <p className="text-xs text-slate-500">{t("Users, settings and the admin page are always for admins only. The dashboard shows each person only the figures from pages their role opens.")}</p>
      <Submit>{submit}</Submit>
    </ActionForm>
  );
}
