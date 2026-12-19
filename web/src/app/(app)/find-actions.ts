"use server";

import { currentAccess, requireUser } from "@/lib/auth";
import { canOpen } from "@/lib/permissions";
import { findAnything, type FindGroup } from "@/lib/services/find";

/** For the "Find anything" box (Ctrl+K). Only what this person's role may open. */
export async function find(query: string): Promise<FindGroup[]> {
  await requireUser();
  const access = await currentAccess();
  const groups = await findAnything(String(query ?? "").slice(0, 100));
  return groups.map((g) => ({ ...g, hits: g.hits.filter((h) => canOpen(access, h.href)) })).filter((g) => g.hits.length > 0);
}
