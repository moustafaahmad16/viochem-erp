"use server";

import { PrismaClient } from "@prisma/client";
import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/forms";
import { fail } from "@/lib/actions";
import { logoDataUrl } from "@/lib/company";
import { db } from "@/lib/db";
import { isIndustryId } from "@/lib/industry";
import { lockOwnerPage, missingOwnerSettings, requireOwner, unlockOwnerPage } from "@/lib/owner/lock";
import { cleanSlug, createOnlineCopy, ProvisionError } from "@/lib/owner/provision";
import { UserError } from "@/lib/services/errors";

const field = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export async function openOwnerPage(_: FormState, fd: FormData): Promise<FormState> {
  try {
    await unlockOwnerPage(String(fd.get("password") ?? ""));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/owner");
  return { ok: "Opened." };
}

export async function closeOwnerPage() {
  await lockOwnerPage();
  revalidatePath("/owner");
}

/** Make a new company's online copy: its own database and Vercel project, and its first admin. */
export async function createCompany(_: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireOwner();
    const missing = missingOwnerSettings();
    if (missing.length) throw new UserError(`Set ${missing.join(" and ")} on this server first.`);
    const name = field(fd, "name");
    if (!name) throw new UserError("Type the company's name.");
    const industry = field(fd, "industry");
    if (!isIndustryId(industry)) throw new UserError("Choose a business type from the list.");
    const slug = cleanSlug(field(fd, "slug"));
    if (!slug) throw new UserError("The web address name should be 4 to 40 lower-case letters, digits or dashes, starting with a letter.");
    const adminEmail = field(fd, "adminEmail").toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) throw new UserError("Type the first admin's email.");
    const adminPassword = String(fd.get("adminPassword") ?? "");
    if (adminPassword.length < 12) throw new UserError("The first admin's password should be at least 12 characters. It also opens that company's admin page.");
    let logo: string | null = null;
    const file = fd.get("logo");
    if (file instanceof File && file.size > 0) {
      const read = logoDataUrl(file.type, new Uint8Array(await file.arrayBuffer()));
      if ("error" in read) throw new UserError(read.error);
      logo = read.url;
    }
    if (await db.companyCopy.findUnique({ where: { slug } })) throw new UserError("A company with that web address name was already made. Choose another.");

    const owner = new PrismaClient({ datasourceUrl: process.env.OWNER_DATABASE_URL });
    let made;
    try {
      made = await createOnlineCopy(
        { name, tradingName: field(fd, "tradingName"), industry, slug, adminEmail, adminPassword, logo },
        { databaseUrl: process.env.OWNER_DATABASE_URL!, vercelToken: process.env.VERCEL_TOKEN!, vercelTeamId: process.env.VERCEL_TEAM_ID || undefined },
        async (sql) => void (await owner.$executeRawUnsafe(sql)),
      );
    } finally {
      await owner.$disconnect();
    }
    await db.companyCopy.create({ data: { name, industry, kind: "online", slug, databaseName: made.databaseName, vercelProjectId: made.vercelProjectId, url: made.url, adminEmail } });
  } catch (e) {
    if (e instanceof ProvisionError) return { error: e.message };
    return fail(e);
  }
  revalidatePath("/owner");
  return { ok: "Made. The new company opens at its address in about 3 minutes, once Vercel has built it." };
}

/** Note a company installed on Windows by hand, so the list has every company. */
export async function noteWindowsCompany(_: FormState, fd: FormData): Promise<FormState> {
  try {
    await requireOwner();
    const name = field(fd, "name");
    if (!name) throw new UserError("Type the company's name.");
    const industry = field(fd, "industry");
    if (!isIndustryId(industry)) throw new UserError("Choose a business type from the list.");
    await db.companyCopy.create({ data: { name, industry, kind: "windows" } });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/owner");
  return { ok: "Added to the list." };
}
