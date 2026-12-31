import { cache } from "react";
import { db } from "@/lib/db";
import { DEFAULT_INDUSTRY, industryTemplate, isIndustryId, type IndustryTemplate } from "@/lib/industry";
import { UserError } from "./errors";

/** This company's industry template, read once per request. A database with no settings yet is the default trade. */
export const getIndustry = cache(async (): Promise<IndustryTemplate> => {
  const row = await db.etaSettings.findUnique({ where: { id: 1 }, select: { industry: true } });
  return industryTemplate(row?.industry ?? DEFAULT_INDUSTRY);
});

/**
 * Set the template of a new company's system. Only while it has no users yet: the type is chosen
 * when the system is created (the Windows app's first start, or INDUSTRY for the first deploy) and
 * stays fixed after that, so nobody inside the company can change it.
 */
export async function setIndustry(id: string) {
  if (!isIndustryId(id)) throw new UserError("Choose a business type from the list.");
  if (await db.user.count()) throw new UserError("The business type is chosen when the system is created, and can't change after.");
  await db.etaSettings.upsert({ where: { id: 1 }, update: { industry: id }, create: { id: 1, industry: id } });
}
