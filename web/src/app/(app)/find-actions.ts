"use server";

import { requireUser } from "@/lib/auth";
import { findAnything, type FindGroup } from "@/lib/services/find";

/** For the "Find anything" box (Ctrl+K). */
export async function find(query: string): Promise<FindGroup[]> {
  await requireUser();
  return findAnything(String(query ?? "").slice(0, 100));
}
