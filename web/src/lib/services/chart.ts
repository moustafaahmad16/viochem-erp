import type { LedgerSection } from "@prisma/client";
import { db } from "@/lib/db";
import { UserError } from "./errors";
import { SECTIONS } from "./gl";

/**
 * Add an account to the chart. A main account has a four-digit code and a section. A sub-account
 * goes under a main account: it takes that account's section and the next code under it, like
 * 2420-01, 2420-02 under 2420 Investors. One level only, so a report is never more than two deep.
 */
export async function addAccount(input: { code?: string | null; name: string; section?: string | null; parentId?: number | null }) {
  const name = input.name.replace(/\s+/g, " ").trim();
  if (!name) throw new UserError("Name is required.");
  if (input.parentId) {
    const parent = await db.ledgerAccount.findUnique({ where: { id: input.parentId }, include: { children: { select: { code: true } } } });
    if (!parent || !parent.active) throw new UserError("Choose an account that is in use.");
    if (parent.system) throw new UserError(`${parent.code} ${parent.name} is kept from documents, so it can't have sub-accounts.`);
    if (parent.parentId) throw new UserError(`${parent.code} ${parent.name} is already a sub-account. Put the new one under its main account.`);
    const used = new Set(parent.children.map((c) => c.code));
    let n = 1;
    while (used.has(`${parent.code}-${String(n).padStart(2, "0")}`)) n++;
    const code = `${parent.code}-${String(n).padStart(2, "0")}`;
    if (await db.ledgerAccount.findUnique({ where: { code } })) throw new UserError(`Code ${code} is already used.`);
    return db.ledgerAccount.create({ data: { code, name, section: parent.section, parentId: parent.id } });
  }
  const code = (input.code ?? "").trim();
  if (!/^\d{4}$/.test(code)) throw new UserError("Codes are four digits, like 6230.");
  const section = input.section as LedgerSection;
  if (!section || !(section in SECTIONS)) throw new UserError("Choose a section.");
  if (await db.ledgerAccount.findUnique({ where: { code } })) throw new UserError(`Code ${code} is already used.`);
  return db.ledgerAccount.create({ data: { code, name, section } });
}
