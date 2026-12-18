import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { translator, type Lang } from "@/i18n/core";
import { UserError } from "@/lib/services/errors";
import type { ChatResult, JsonSchema } from "./adapter";
import { aiProvider } from "./provider";
import { MONTHLY_REVIEW, ROLE_INFO, systemPrompt, type VioRole } from "./roles";
import { vioTools } from "./tools";
import { checkBudget, recordUsage } from "./usage";

type VioUser = { id: number; name: string; askVio: boolean; active: boolean; role: string };

/**
 * Only admins that an admin has turned Ask Vio on for may use it: it sees every figure in the
 * business, money included. For now that is the owner alone.
 */
export function canUseVio(user: VioUser | null | undefined): user is VioUser {
  return Boolean(user?.active && user.askVio && user.role === "ADMIN");
}

/** Turns Ask Vio on or off for a user. Only admins can have it. */
export async function setAskVio(userId: number, on: boolean) {
  const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (on && u.role !== "ADMIN") throw new UserError("Ask Vio can only be turned on for an admin.");
  await db.user.update({ where: { id: userId }, data: { askVio: on } });
}

function assertVio(user: VioUser) {
  if (!canUseVio(user)) throw new UserError("Ask Vio isn't turned on for you. An admin can turn it on under Users.");
}

const LANG_NAME: Record<Lang, string> = { en: "English", ar: "Arabic" };

/** What Vio is told about the moment, ahead of the question. Kept out of the cached instructions on purpose. */
export function contextLine(lang: Lang, page: string | null, now = today()) {
  const t = translator("en");
  return `[Today is ${t.date(now)}. The app is in ${LANG_NAME[lang]}.${page ? ` The owner has ${page} open.` : ""}]`;
}

/** A short, friendly message for when the AI service itself fails. */
function serviceError(e: unknown): never {
  if (e instanceof UserError) throw e;
  if (e instanceof Anthropic.AuthenticationError) throw new UserError("The Ask Vio key (ANTHROPIC_API_KEY) was refused. Check it in the server's settings.");
  if (e instanceof Anthropic.RateLimitError) throw new UserError("Vio is busy right now. Try again in a minute.");
  if (e instanceof Anthropic.APIError) throw new UserError(`Vio couldn't answer right now (${e.status ?? "no connection"}). Try again in a minute.`);
  throw e;
}

export type VioReply = { conversationId: number; reply: string; tools: string[] };

/** One question to one of the advisors. Starts a conversation, or carries one on. */
export async function askVio(
  user: VioUser,
  input: { conversationId: number | null; role: VioRole; text: string; lang: Lang; page: string | null; review?: boolean },
): Promise<VioReply> {
  assertVio(user);
  const text = (input.review ? MONTHLY_REVIEW : input.text).trim();
  if (!text) throw new UserError("Type a question for Vio.");
  if (text.length > 4000) throw new UserError("That question is too long. Keep it under 4,000 characters.");
  await checkBudget();

  let conversation = input.conversationId ? await db.vioConversation.findUnique({ where: { id: input.conversationId }, include: { messages: { orderBy: { id: "asc" } } } }) : null;
  if (conversation && conversation.userId !== user.id) conversation = null;
  // A conversation stays with the advisor it started with; picking another one starts afresh.
  if (conversation && conversation.role !== input.role) conversation = null;
  const history = (conversation?.messages ?? []).slice(-20).map((m) => ({ author: m.author as "user" | "assistant", text: m.text }));

  let result: ChatResult;
  try {
    result = await aiProvider().chat({
      tier: input.review ? "deep" : "main",
      system: systemPrompt(input.role),
      history,
      message: `${contextLine(input.lang, input.page)}\n\n${text}`,
      tools: vioTools(user),
      maxSteps: input.review ? 12 : 8,
    });
  } catch (e) {
    serviceError(e);
  }
  await recordUsage(input.review ? "review" : "chat", user.id, result.usage);

  const reply =
    result.stopped === "refusal"
      ? "I can't help with that one. Try asking it another way."
      : result.text || (result.stopped === "max_steps" ? "I looked at a lot of data but couldn't finish an answer. Try a narrower question." : "I don't have an answer for that.");

  const shown = input.review ? `${ROLE_INFO.strategy.label}: monthly review` : text;
  if (!conversation) {
    conversation = await db.vioConversation.create({ data: { userId: user.id, userName: user.name, role: input.role, title: shown.slice(0, 80) }, include: { messages: true } });
  } else {
    await db.vioConversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });
  }
  await db.vioMessage.createMany({
    data: [
      { conversationId: conversation.id, author: "user", text: shown },
      { conversationId: conversation.id, author: "assistant", text: reply, tools: [...new Set(result.toolsUsed)].join(",") || null },
    ],
  });
  return { conversationId: conversation.id, reply, tools: [...new Set(result.toolsUsed)] };
}

// ---------- The daily briefing ----------

export type BriefingItem = { title: string; detail: string; href: string | null; tone: "urgent" | "watch" | "good" };

/** The figures each advisor's briefing is written from: the same tools as the chat, with fixed questions. */
const BRIEFING_FACTS: Record<VioRole, [string, Record<string, unknown>][]> = {
  sales: [
    ["customers", { sort: "sales", limit: 20 }],
    ["receivables", { limit: 10 }],
    ["open_quotes", { limit: 15 }],
    ["supply_gap", {}],
  ],
  procurement: [
    ["reorder_needs", { limit: 20 }],
    ["open_shipments", {}],
    ["supply_gap", {}],
    ["expiring_batches", { days: 90 }],
  ],
  finance: [
    ["business_snapshot", {}],
    ["cash_and_cheques", { days: 30 }],
    ["receivables", { limit: 10 }],
    ["payables", {}],
  ],
  strategy: [
    ["business_snapshot", {}],
    ["sales_margin", { group_by: "item", sort: "margin", limit: 10 }],
    ["sales_margin", { group_by: "customer", sort: "margin", limit: 10 }],
    ["product_movement", { movement: "slow", sort: "onHand", limit: 10 }],
  ],
};

const BRIEFING_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string", description: "One line, at most 12 words." },
          detail: { type: "string", description: "One or two sentences: the figures and what to do." },
          href: { type: "string", description: "The page to open, copied from the data, or an empty string." },
          tone: { type: "string", enum: ["urgent", "watch", "good"] },
        },
        required: ["title", "detail", "href", "tone"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const SAFE_HREF = /^\/[a-z-]+(\/\d+)?$/;

/** Keeps only well-formed items, at most five, and only links to pages of the app. */
export function cleanBriefing(raw: unknown): BriefingItem[] {
  const items = raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : [];
  return items
    .filter((i): i is Record<string, unknown> => Boolean(i) && typeof i === "object")
    .filter((i) => typeof i.title === "string" && i.title.trim() && typeof i.detail === "string")
    .slice(0, 5)
    .map((i) => ({
      title: String(i.title).trim(),
      detail: String(i.detail).trim(),
      href: typeof i.href === "string" && SAFE_HREF.test(i.href) ? i.href : null,
      tone: i.tone === "urgent" || i.tone === "good" ? i.tone : "watch",
    }));
}

/**
 * Today's three to five points for one advisor. Made the first time it is asked for each day (and
 * language), then kept, so opening the dashboard again costs nothing. `refresh` makes it again.
 */
export async function dailyBriefing(user: VioUser, role: VioRole, lang: Lang, refresh = false): Promise<{ items: BriefingItem[]; createdAt: Date }> {
  assertVio(user);
  const day = today();
  const kept = await db.vioBriefing.findUnique({ where: { day_role_lang: { day, role, lang } } });
  if (kept && !refresh) return { items: cleanBriefing(JSON.parse(kept.items)), createdAt: kept.createdAt };
  await checkBudget();

  const tools = vioTools(user);
  const facts = await Promise.all(
    BRIEFING_FACTS[role].map(async ([name, args]) => {
      const tool = tools.find((t) => t.name === name)!;
      return { [name]: await tool.run(args) };
    }),
  );
  let result: ChatResult;
  try {
    result = await aiProvider().chat({
      tier: "fast",
      system: systemPrompt(role),
      history: [],
      message: `${contextLine(lang, "/")}\n\nWrite today's briefing for the dashboard: the 3 to 5 things that most need the owner's attention today, most important first, from these figures only. Each item: a short title, one or two sentences with the key figures and the action, the href of the page to open (copied from the data) and a tone (urgent, watch or good). Write in ${LANG_NAME[lang]}.\n\n${JSON.stringify(facts)}`,
      tools: [],
      json: BRIEFING_SCHEMA,
    });
  } catch (e) {
    serviceError(e);
  }
  await recordUsage("briefing", user.id, result.usage);
  let items: BriefingItem[] = [];
  try {
    items = cleanBriefing(JSON.parse(result.text));
  } catch {
    items = [];
  }
  const saved = await db.vioBriefing.upsert({
    where: { day_role_lang: { day, role, lang } },
    create: { day, role, lang, items: JSON.stringify({ items }) },
    update: { items: JSON.stringify({ items }), createdAt: new Date() },
  });
  return { items, createdAt: saved.createdAt };
}

/** The owner's recent conversations, newest first. */
export function recentConversations(userId: number, take = 15) {
  return db.vioConversation.findMany({ where: { userId }, orderBy: { updatedAt: "desc" }, take, select: { id: true, role: true, title: true, updatedAt: true } });
}

export async function loadConversation(userId: number, id: number) {
  const c = await db.vioConversation.findUnique({ where: { id }, include: { messages: { orderBy: { id: "asc" } } } });
  return c && c.userId === userId ? c : null;
}
