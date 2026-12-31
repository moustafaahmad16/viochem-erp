import { cache } from "react";
import { db } from "@/lib/db";
import { DEFAULT_INDUSTRY, industryTemplate, isIndustryId, type IndustryTemplate } from "@/lib/industry";
import { UserError } from "./errors";

/** This company's industry template, read once per request. A database with no settings yet is the default trade. */
export const getIndustry = cache(async (): Promise<IndustryTemplate> => {
  const row = await db.etaSettings.findUnique({ where: { id: 1 }, select: { industry: true } });
  return industryTemplate(row?.industry ?? DEFAULT_INDUSTRY);
});

/** Switch this company to another template. Nothing stored changes, only what the screens show. */
export async function setIndustry(id: string) {
  if (!isIndustryId(id)) throw new UserError("Choose a business type from the list.");
  await db.etaSettings.upsert({ where: { id: 1 }, update: { industry: id }, create: { id: 1, industry: id } });
}
