import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

// Creates the first admin user from ADMIN_EMAIL and ADMIN_PASSWORD, if there are no users yet.
// A new company's first deploy also stamps the system with its company, from variables the owner
// page sets when it creates the copy: INDUSTRY (chemicals when unset), COMPANY_NAME,
// COMPANY_TRADING_NAME and COMPANY_LOGO (a data URL). They are read only here, with the first admin,
// so they never change once the system is in use. Without them it is VIOCHEM, as before.

/** The ids in src/lib/industry.ts (tests/industry.test.ts keeps the two the same). */
export const INDUSTRIES = ["chemicals", "electrical"];
const db = new PrismaClient();

async function main() {
  if (await db.user.count()) return;
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD to create the first user");
  const industry = process.env.INDUSTRY?.trim().toLowerCase() || "chemicals";
  if (!INDUSTRIES.includes(industry)) throw new Error(`INDUSTRY should be one of ${INDUSTRIES.join(", ")}`);
  const company = { industry };
  const name = process.env.COMPANY_NAME?.trim();
  if (name) Object.assign(company, { name, tradingName: process.env.COMPANY_TRADING_NAME?.trim() || name });
  if (process.env.COMPANY_LOGO?.startsWith("data:image/")) company.logo = process.env.COMPANY_LOGO;
  await db.etaSettings.upsert({ where: { id: 1 }, update: company, create: { id: 1, ...company } });
  await db.user.create({ data: { email, name: "Admin", role: "ADMIN", passwordHash: await bcrypt.hash(password, 10) } });
  console.log(`Created admin user ${email}`);
}

main().finally(() => db.$disconnect());
