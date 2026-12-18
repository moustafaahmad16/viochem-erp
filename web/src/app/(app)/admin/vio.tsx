import { Badge, Card, Stat, Table } from "@/components/ui";
import type { T } from "@/i18n/core";
import { db } from "@/lib/db";
import { ROLE_INFO, isVioRole } from "@/lib/vio/roles";
import { usageSummary } from "@/lib/vio/usage";

// Cents, except for a cost under a cent, which would otherwise show as nothing.
const usd = (v: { toFixed(n: number): string; toNumber(): number }) => (v.toNumber() > 0 && v.toNumber() < 0.01 ? "< $0.01" : `$${v.toFixed(2)}`);
const KIND = { chat: "Chat", briefing: "Daily briefing", review: "Monthly review" } as Record<string, string>;

/** Ask Vio on the admin page: what it has cost this month against the cap, and every conversation. */
export async function VioAdmin({ t, when }: { t: T; when: (d: Date) => string }) {
  const [usage, conversations, users] = await Promise.all([
    usageSummary(),
    db.vioConversation.findMany({ orderBy: { updatedAt: "desc" }, take: 30, include: { messages: { orderBy: { id: "asc" } } } }),
    db.user.findMany({ where: { askVio: true, role: "ADMIN", active: true }, select: { name: true } }),
  ]);
  const used = usage.cap.isZero() ? 100 : Math.min(100, usage.spent.div(usage.cap).times(100).toNumber());
  const keySet = Boolean(process.env.ANTHROPIC_API_KEY);
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label={t("Spent this month")}
          value={<span dir="ltr">{usd(usage.spent)}</span>}
          tone={used >= 100 ? "warn" : "default"}
          hint={
            <span>
              <span className="mb-1 block h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <span className={`block h-full rounded-full ${used >= 90 ? "bg-red-500" : used >= 70 ? "bg-amber-400" : "bg-emerald-500"}`} style={{ width: `${used}%` }} />
              </span>
              {t("{pct}% of the {cap} monthly cap", { pct: used < 10 ? Math.round(used * 10) / 10 : Math.round(used), cap: usd(usage.cap) })}
            </span>
          }
        />
        <Stat label={t("Calls to the AI this month")} value={usage.calls} hint={t("A question that looks at several things makes several calls.")} />
        <Stat label={t("Who can use it")} value={users.length ? users.map((u) => u.name).join(", ") : t("Nobody yet")} hint={keySet ? t("Turned on under Users.") : t("ANTHROPIC_API_KEY is not set on the server, so Vio can't answer.")} tone={keySet ? "default" : "warn"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={t("By use")} padded={false}>
          <Table head={<tr><th>{t("Use")}</th><th className="num">{t("Calls")}</th><th className="num">{t("Cost")}</th></tr>} empty={t("Nothing yet this month.")}>
            {usage.byKind.map((r) => (
              <tr key={r.key}><td>{t(KIND[r.key] ?? r.key)}</td><td className="num">{r.calls}</td><td className="num" dir="ltr">{usd(r.cost)}</td></tr>
            ))}
          </Table>
        </Card>
        <Card title={t("By model")} padded={false}>
          <Table head={<tr><th>{t("Model")}</th><th className="num">{t("Calls")}</th><th className="num">{t("Cost")}</th></tr>} empty={t("Nothing yet this month.")}>
            {usage.byModel.map((r) => (
              <tr key={r.key}><td dir="ltr" className="font-mono text-xs">{r.key}</td><td className="num">{r.calls}</td><td className="num" dir="ltr">{usd(r.cost)}</td></tr>
            ))}
          </Table>
        </Card>
      </div>

      <Card title={t("Conversations")} padded={false}>
        <Table head={<tr><th>{t("Last time")}</th><th>{t("Advisor")}</th><th>{t("Conversation")}</th></tr>} empty={t("No conversations yet.")}>
          {conversations.map((c) => (
            <tr key={c.id}>
              <td className="whitespace-nowrap align-top text-slate-600">{when(c.updatedAt)}<div className="text-xs text-slate-400">{c.userName}</div></td>
              <td className="align-top"><Badge color="blue">{isVioRole(c.role) ? t(ROLE_INFO[c.role].label) : c.role}</Badge></td>
              <td className="align-top">
                <details>
                  <summary className="cursor-pointer font-medium text-slate-900"><bdi>{c.title}</bdi><span className="ms-2 text-xs font-normal text-slate-500">{t("{n} messages", { n: c.messages.length })}</span></summary>
                  <div className="mt-2 space-y-2">
                    {c.messages.map((m) => (
                      <div key={m.id} className={`rounded-lg px-3 py-2 text-sm whitespace-pre-wrap ${m.author === "user" ? "bg-brand-50" : "bg-slate-50"}`}>
                        {m.text}
                        {m.tools && <div className="mt-1 font-mono text-[11px] text-slate-400" dir="ltr">{m.tools}</div>}
                      </div>
                    ))}
                  </div>
                </details>
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
