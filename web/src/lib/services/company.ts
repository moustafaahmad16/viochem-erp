import { cache } from "react";
import { DEFAULT_COMPANY } from "@/lib/company";
import { db } from "@/lib/db";

/** This system's company: its names, and whether it has a logo of its own. Read once per request. */
export const getCompany = cache(async () => {
  const row = await db.etaSettings.findUnique({ where: { id: 1 }, select: { name: true, tradingName: true, logo: true } });
  const name = row?.name?.trim() || DEFAULT_COMPANY.name;
  return {
    name,
    tradingName: row?.tradingName?.trim() || DEFAULT_COMPANY.tradingName,
    logo: row?.logo ?? null,
    /** VIOCHEM's system, which keeps the logo in public/logo.png. */
    isViochem: name === DEFAULT_COMPANY.name,
  };
});
