import { logoDataUrl } from "@/lib/company";
import { db } from "@/lib/db";
import { isIndustryId } from "@/lib/industry";
import { UserError } from "./errors";

export type NewCompany = { name: string; tradingName?: string | null; industry: string; logo?: File | null };

/**
 * Stamp a new system with its company: names, business type and logo. Only while it has no users,
 * so it happens once, when the system is created, and nobody inside the company can redo it.
 */
export async function setUpCompany(c: NewCompany) {
  if (await db.user.count()) throw new UserError("The business type is chosen when the system is created, and can't change after.");
  if (!isIndustryId(c.industry)) throw new UserError("Choose a business type from the list.");
  const name = c.name.trim();
  if (!name) throw new UserError("Type the company's name.");
  let logo: string | null = null;
  if (c.logo && c.logo.size > 0) {
    const read = logoDataUrl(c.logo.type, new Uint8Array(await c.logo.arrayBuffer()));
    if ("error" in read) throw new UserError(read.error);
    logo = read.url;
  }
  const data = { name, tradingName: c.tradingName?.trim() || name, industry: c.industry, logo };
  await db.etaSettings.upsert({ where: { id: 1 }, update: data, create: { id: 1, ...data } });
}
