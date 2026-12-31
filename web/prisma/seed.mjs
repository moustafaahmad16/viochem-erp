import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

// Creates the first admin user from ADMIN_EMAIL and ADMIN_PASSWORD, if there are no users yet.
// A new company's first deploy also sets its business type from INDUSTRY (chemicals when unset).
// It is set only here, with the first admin, so it never changes once the system is in use.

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
  await db.etaSettings.upsert({ where: { id: 1 }, update: { industry }, create: { id: 1, industry } });
  await db.user.create({ data: { email, name: "Admin", role: "ADMIN", passwordHash: await bcrypt.hash(password, 10) } });
  console.log(`Created admin user ${email}`);
}

main().finally(() => db.$disconnect());
