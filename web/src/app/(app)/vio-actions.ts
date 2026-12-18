"use server";

import { getLang } from "@/i18n/server";
import { requireUser } from "@/lib/auth";
import { UserError } from "@/lib/services/errors";
import { isVioRole } from "@/lib/vio/roles";
import { askVio, canUseVio, dailyBriefing, loadConversation, recentConversations, type BriefingItem } from "@/lib/vio/vio";

type Fail = { error: string };
const failed = (e: unknown): Fail => {
  if (e instanceof UserError) return { error: e.message };
  console.error(e);
  return { error: "Something went wrong. Please try again." };
};

async function vioUser() {
  const user = await requireUser();
  if (!canUseVio(user)) throw new UserError("Ask Vio isn't turned on for you. An admin can turn it on under Users.");
  return user;
}

/** A question from the Ask Vio panel. */
export async function ask(input: { conversationId: number | null; role: string; text: string; page: string | null; review?: boolean }) {
  try {
    const user = await vioUser();
    if (!isVioRole(input.role)) throw new UserError("Pick one of the four advisors.");
    return await askVio(user, {
      conversationId: typeof input.conversationId === "number" ? input.conversationId : null,
      role: input.role,
      text: String(input.text ?? ""),
      lang: await getLang(),
      page: typeof input.page === "string" ? input.page.slice(0, 200) : null,
      review: Boolean(input.review),
    });
  } catch (e) {
    return failed(e);
  }
}

/** Today's briefing for one advisor, on the dashboard. */
export async function briefing(role: string, refresh = false): Promise<{ items: BriefingItem[]; createdAt: string } | Fail> {
  try {
    const user = await vioUser();
    if (!isVioRole(role)) throw new UserError("Pick one of the four advisors.");
    const b = await dailyBriefing(user, role, await getLang(), refresh);
    return { items: b.items, createdAt: b.createdAt.toISOString() };
  } catch (e) {
    return failed(e);
  }
}

export async function conversations() {
  const user = await vioUser();
  return (await recentConversations(user.id)).map((c) => ({ ...c, updatedAt: c.updatedAt.toISOString() }));
}

export async function openConversation(id: number) {
  const user = await vioUser();
  const c = await loadConversation(user.id, Number(id));
  if (!c) return null;
  return { id: c.id, role: c.role, messages: c.messages.map((m) => ({ author: m.author as "user" | "assistant", text: m.text })) };
}
