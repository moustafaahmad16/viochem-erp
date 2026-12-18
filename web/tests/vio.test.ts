import Decimal from "decimal.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { AiProvider, ChatRequest, ChatResult } from "@/lib/vio/adapter";
import { toolResultText } from "@/lib/vio/adapter";
import { setProviderForTests } from "@/lib/vio/provider";
import { systemPrompt, VIO_ROLES } from "@/lib/vio/roles";
import { plain, sqlRefusal, vioTools } from "@/lib/vio/tools";
import { costOf, monthlyCap, spentThisMonth } from "@/lib/vio/usage";
import { askVio, canUseVio, cleanBriefing, contextLine, dailyBriefing, setAskVio } from "@/lib/vio/vio";

/** Stands in for the AI: records what it was asked and answers from a script. */
class FakeAi implements AiProvider {
  name = "fake";
  requests: ChatRequest[] = [];
  constructor(private answer: (req: ChatRequest) => Promise<Partial<ChatResult>> | Partial<ChatResult>) {}
  async chat(req: ChatRequest): Promise<ChatResult> {
    this.requests.push(req);
    const a = await this.answer(req);
    return { text: "", toolsUsed: [], usage: [{ model: "claude-sonnet-5-5", inputTokens: 10_000, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0 }], ...a };
  }
}

let owner: Awaited<ReturnType<typeof db.user.create>>;
let staff: Awaited<ReturnType<typeof db.user.create>>;

beforeAll(async () => {
  owner = await db.user.create({ data: { email: "vio-owner@test", name: "Vio Owner", passwordHash: "x", role: "ADMIN", askVio: true } });
  staff = await db.user.create({ data: { email: "vio-staff@test", name: "Vio Staff", passwordHash: "x", role: "STAFF" } });
  await db.item.create({ data: { code: "VIO-ITEM", name: "Vio Linalool" } });
});

afterEach(() => {
  setProviderForTests(null);
  delete process.env.VIO_MONTHLY_CAP_USD;
});

afterAll(async () => {
  await db.vioUsage.deleteMany();
});

describe("cost", () => {
  it("prices each model by its tokens, cache included", () => {
    const u = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 };
    expect(costOf({ model: "claude-sonnet-5-5", ...u }).toNumber()).toBe(2 + 10 + 0.1 + 2.5);
    expect(costOf({ model: "claude-haiku-5-5", ...u }).toNumber()).toBe(0.1 + 0.5 + 0.01 + 0.125);
    expect(costOf({ model: "claude-opus-5-5", inputTokens: 20_000, outputTokens: 2_000, cacheReadTokens: 0, cacheWriteTokens: 0 }).toNumber()).toBe(0.12);
  });

  it("counts an unknown model at the dearest price rather than too little", () => {
    const u = { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(costOf({ model: "some-new-model", ...u }).toNumber()).toBeGreaterThan(costOf({ model: "claude-opus-5-5", ...u }).toNumber());
  });

  it("caps spending at $50 a month unless VIO_MONTHLY_CAP_USD says otherwise", () => {
    expect(monthlyCap().toNumber()).toBe(50);
    process.env.VIO_MONTHLY_CAP_USD = "120";
    expect(monthlyCap().toNumber()).toBe(120);
    process.env.VIO_MONTHLY_CAP_USD = "nonsense";
    expect(monthlyCap().toNumber()).toBe(50);
  });
});

describe("what Vio may read", () => {
  it("never reads private tables with SQL", () => {
    expect(sqlRefusal('SELECT * FROM "User"')).toMatch(/User table is private/);
    expect(sqlRefusal("select email, passwordhash from user")).toMatch(/private/);
    expect(sqlRefusal('SELECT * FROM "EtaSettings"')).toMatch(/private/);
    expect(sqlRefusal('SELECT content FROM "ShipmentDocument"')).toMatch(/private/);
    expect(sqlRefusal("SELECT * FROM pg_user")).toMatch(/System tables/);
    expect(sqlRefusal("SELECT name FROM sqlite_master")).toMatch(/System tables/);
  });

  it("reads the business tables, columns that only look like a private table included", () => {
    expect(sqlRefusal('SELECT "number", "customerId" FROM "Invoice"')).toBeNull();
    expect(sqlRefusal('SELECT "userName" FROM "Expense"')).toBeNull();
  });

  it("runs SQL read-only, and refuses anything that would change data", async () => {
    const sql = vioTools(owner).find((t) => t.name === "run_sql")!;
    const r = (await sql.run({ sql: `SELECT "code" FROM "Item" WHERE "code" = 'VIO-ITEM'` })) as { rows: unknown[][] };
    expect(r.rows).toEqual([["VIO-ITEM"]]);
    await expect(sql.run({ sql: `DELETE FROM "Item" WHERE "code" = 'VIO-ITEM'` })).rejects.toThrow(/would change data/);
    await expect(sql.run({ sql: 'SELECT * FROM "User"' })).rejects.toThrow(/private/);
    expect(await db.item.count({ where: { code: "VIO-ITEM" } })).toBe(1);
  });

  it("gives every tool's result as short plain JSON", async () => {
    for (const tool of vioTools(owner).filter((t) => t.name !== "run_sql")) {
      const input = tool.name === "find" ? { query: "Vio" } : tool.name === "customer_history" ? { customer_id: 0 } : tool.name === "price_history" ? { customer_id: 0, product_ids: [] } : {};
      if (tool.name === "customer_history") {
        await expect(tool.run(input)).rejects.toThrow(/no customer/);
        continue;
      }
      const text = toolResultText(await tool.run(input));
      expect(text, tool.name).not.toMatch(/"d":\[|"s":1,"e":/); // no raw Decimal objects
    }
  });

  it("turns amounts into numbers and dates into days", () => {
    expect(plain({ a: new Decimal("1234.5678"), d: new Date("2026-12-18T00:00:00Z"), n: null, list: [new Decimal(1)] })).toEqual({ a: 1234.57, d: "2026-12-18", n: null, list: [1] });
  });

  it("cuts off a result that is too long", () => {
    expect(toolResultText("x".repeat(100), 20)).toMatch(/cut off here/);
  });
});

describe("who can use it", () => {
  it("is for admins it was turned on for, nobody else", async () => {
    expect(canUseVio(owner)).toBe(true);
    expect(canUseVio(staff)).toBe(false);
    expect(canUseVio({ ...owner, askVio: false })).toBe(false);
    expect(canUseVio({ ...owner, active: false })).toBe(false);
    await expect(setAskVio(staff.id, true)).rejects.toThrow(/only be turned on for an admin/);
    await expect(askVio(staff, { conversationId: null, role: "sales", text: "Hi", lang: "en", page: null })).rejects.toThrow(/isn't turned on/);
  });
});

describe("asking Vio", () => {
  it("answers with the advisor's instructions, the data tools and the moment, and keeps the conversation", async () => {
    const ai = new FakeAi((req) => ({ text: req.history.length ? "Second answer" : "Call [Vio Customer](/customers/1) today.", toolsUsed: ["customers", "receivables", "customers"] }));
    setProviderForTests(ai);
    const first = await askVio(owner, { conversationId: null, role: "sales", text: "Who should I call?", lang: "ar", page: "/customers" });
    expect(first.reply).toBe("Call [Vio Customer](/customers/1) today.");
    expect(first.tools).toEqual(["customers", "receivables"]);
    expect(ai.requests[0].system).toBe(systemPrompt("sales"));
    expect(ai.requests[0].tier).toBe("main");
    expect(ai.requests[0].message).toMatch(/^\[Today is .+\. The app is in Arabic\. The owner has \/customers open\.\]\n\nWho should I call\?$/);
    expect(ai.requests[0].tools.map((t) => t.name)).toContain("run_sql");

    const second = await askVio(owner, { conversationId: first.conversationId, role: "sales", text: "And then?", lang: "en", page: null });
    expect(second.conversationId).toBe(first.conversationId);
    expect(ai.requests[1].history).toEqual([
      { author: "user", text: "Who should I call?" },
      { author: "assistant", text: "Call [Vio Customer](/customers/1) today." },
    ]);
    const saved = await db.vioMessage.findMany({ where: { conversationId: first.conversationId }, orderBy: { id: "asc" } });
    expect(saved.map((m) => [m.author, m.text])).toEqual([
      ["user", "Who should I call?"],
      ["assistant", "Call [Vio Customer](/customers/1) today."],
      ["user", "And then?"],
      ["assistant", "Second answer"],
    ]);
    expect(saved[1].tools).toBe("customers,receivables");

    // Another advisor starts a new conversation.
    const other = await askVio(owner, { conversationId: first.conversationId, role: "finance", text: "Cash?", lang: "en", page: null });
    expect(other.conversationId).not.toBe(first.conversationId);
    expect(ai.requests[2].history).toEqual([]);
  });

  it("writes the monthly review with the strongest model", async () => {
    const ai = new FakeAi(() => ({ text: "Review" }));
    setProviderForTests(ai);
    await askVio(owner, { conversationId: null, role: "strategy", text: "", lang: "en", page: null, review: true });
    expect(ai.requests[0].tier).toBe("deep");
    expect(ai.requests[0].message).toMatch(/this month's review/);
    expect((await db.vioUsage.findFirst({ orderBy: { id: "desc" } }))?.kind).toBe("review");
  });

  it("records what each call cost, and stops once the month's cap is reached", async () => {
    setProviderForTests(new FakeAi(() => ({ text: "ok" })));
    const before = await spentThisMonth();
    await askVio(owner, { conversationId: null, role: "finance", text: "Margins?", lang: "en", page: null });
    // 10,000 tokens in and 1,000 out on Sonnet: $0.02 + $0.01.
    expect((await spentThisMonth()).minus(before).toNumber()).toBe(0.03);
    process.env.VIO_MONTHLY_CAP_USD = "0.01";
    await expect(askVio(owner, { conversationId: null, role: "finance", text: "Again?", lang: "en", page: null })).rejects.toThrow(/used this month's budget of \$0\.01/);
  });

  it("says so plainly when the AI declines", async () => {
    setProviderForTests(new FakeAi(() => ({ text: "", stopped: "refusal" })));
    const r = await askVio(owner, { conversationId: null, role: "sales", text: "Something odd", lang: "en", page: null });
    expect(r.reply).toMatch(/can't help with that one/);
  });

  it("tells the AI the date and the language, never in the cached instructions", () => {
    expect(contextLine("en", null, new Date("2026-12-18T00:00:00Z"))).toBe("[Today is 18 Dec 2026. The app is in English.]");
    for (const r of VIO_ROLES) expect(systemPrompt(r)).not.toMatch(/Today is|The app is in/);
  });
});

describe("the daily briefing", () => {
  it("is made once a day and kept, until asked to make it again", async () => {
    const ai = new FakeAi(() => ({ text: JSON.stringify({ items: [{ title: "Chase Vio Customer", detail: "EGP 12,000 is 40 days late.", href: "/customers/1", tone: "urgent" }] }) }));
    setProviderForTests(ai);
    const first = await dailyBriefing(owner, "finance", "en");
    expect(first.items).toEqual([{ title: "Chase Vio Customer", detail: "EGP 12,000 is 40 days late.", href: "/customers/1", tone: "urgent" }]);
    expect(ai.requests[0].tier).toBe("fast");
    expect(ai.requests[0].json).toBeTruthy();
    expect(ai.requests[0].message).toMatch(/business_snapshot/);

    await dailyBriefing(owner, "finance", "en");
    expect(ai.requests).toHaveLength(1);
    await dailyBriefing(owner, "finance", "ar");
    expect(ai.requests).toHaveLength(2);
    await dailyBriefing(owner, "finance", "en", true);
    expect(ai.requests).toHaveLength(3);
  });

  it("keeps only well-formed points, at most five, linking only to pages of the app", () => {
    const items = cleanBriefing({
      items: [
        { title: "A", detail: "a", href: "https://example.com", tone: "urgent" },
        { title: "B", detail: "b", href: "javascript:alert(1)", tone: "odd" },
        { title: "", detail: "no title" },
        { title: "C", detail: "c", href: "/products/7", tone: "good" },
        ...Array.from({ length: 6 }, (_, k) => ({ title: `D${k}`, detail: "d", href: "/receivables", tone: "watch" })),
      ],
    });
    expect(items).toHaveLength(5);
    expect(items.slice(0, 3)).toEqual([
      { title: "A", detail: "a", href: null, tone: "urgent" },
      { title: "B", detail: "b", href: null, tone: "watch" },
      { title: "C", detail: "c", href: "/products/7", tone: "good" },
    ]);
    expect(cleanBriefing("not json")).toEqual([]);
  });
});

describe("the Claude provider", () => {
  it("looks things up with the tools, sends every result back, and answers", async () => {
    const { ClaudeProvider } = await import("@/lib/vio/anthropic");
    const bodies: Record<string, unknown>[] = [];
    const headers: Headers[] = [];
    const reply = (content: unknown[], stop: string, model = "claude-sonnet-5-5") =>
      new Response(JSON.stringify({ id: "msg", type: "message", role: "assistant", model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const fetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      headers.push(new Headers(init.headers));
      return bodies.length === 1
        ? reply([{ type: "tool_use", id: "t1", name: "echo", input: { word: "linalool" } }, { type: "tool_use", id: "t2", name: "missing", input: {} }], "tool_use")
        : reply([{ type: "text", text: "Order more linalool." }], "end_turn");
    }) as unknown as typeof globalThis.fetch;
    const ai = new ClaudeProvider("test-key", fetch);
    const r = await ai.chat({
      tier: "main",
      system: "You are Vio.",
      history: [{ author: "user", text: "Earlier" }, { author: "assistant", text: "Earlier answer" }],
      message: "What to order?",
      tools: [{ name: "echo", description: "Echo", input: { type: "object", properties: { word: { type: "string" } } }, run: async (i) => ({ said: i.word }) }],
    });
    expect(r.text).toBe("Order more linalool.");
    expect(r.toolsUsed).toEqual(["echo", "missing"]);
    expect(r.usage).toHaveLength(2);
    expect(r.usage[0]).toEqual({ model: "claude-sonnet-5-5", inputTokens: 100, outputTokens: 20, cacheReadTokens: 50, cacheWriteTokens: 0 });

    const first = bodies[0];
    expect(first.model).toBe("claude-sonnet-5-5");
    expect(first.system).toEqual([{ type: "text", text: "You are Vio.", cache_control: { type: "ephemeral" } }]);
    expect(first.output_config).toEqual({ effort: "medium" });
    expect(first.fallbacks).toBe("default");
    expect(headers[0].get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect((first.messages as unknown[]).length).toBe(3);

    // Both results go back in one message; the unknown tool is an error, not a crash.
    const results = (bodies[1].messages as { role: string; content: { tool_use_id: string; content: string; is_error?: boolean }[] }[]).at(-1)!;
    expect(results.role).toBe("user");
    expect(results.content.map((c) => [c.tool_use_id, c.content, c.is_error ?? false])).toEqual([
      ["t1", '{"said":"linalool"}', false],
      ["t2", "There is no tool called missing.", true],
    ]);
  });

  it("asks for JSON on the briefing model, without a fallback it doesn't have", async () => {
    const { ClaudeProvider } = await import("@/lib/vio/anthropic");
    let body: Record<string, unknown> = {};
    const fetch = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: '{"items":[]}' }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof globalThis.fetch;
    const schema = { type: "object" as const, properties: { items: { type: "array" } }, required: ["items"], additionalProperties: false };
    const r = await new ClaudeProvider("k", fetch).chat({ tier: "fast", system: "s", history: [], message: "m", tools: [], json: schema });
    expect(r.text).toBe('{"items":[]}');
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.output_config).toEqual({ effort: "low", format: { type: "json_schema", schema } });
    expect(body.fallbacks).toBeUndefined();
    expect(body.tools).toBeUndefined();
  });

  it("won't start without a key", async () => {
    const { ClaudeProvider } = await import("@/lib/vio/anthropic");
    expect(() => new ClaudeProvider("")).toThrow(/ANTHROPIC_API_KEY/);
  });
});
