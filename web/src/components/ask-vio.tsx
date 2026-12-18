"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { History, Plus, SendHorizontal, Sparkles, X } from "lucide-react";
import { useT } from "@/i18n/client";
import { ask, conversations, openConversation } from "@/app/(app)/vio-actions";
import { ROLE_INFO, VIO_ROLES, type VioRole } from "@/lib/vio/roles";
import { VioText } from "./vio-text";

type Msg = { author: "user" | "assistant"; text: string };
type Past = { id: number; role: string; title: string; updatedAt: string };

const ROLE_KEY = "vio-role";

/**
 * Ask Vio: the AI advisor, one button away on every page. Pick an advisor, ask a question; Vio looks
 * at the data and answers with links to the records it talks about. Only shown to people an admin
 * turned it on for.
 */
export function AskVio() {
  const t = useT();
  const page = usePathname();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<VioRole>("sales");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [past, setPast] = useState<Past[] | null>(null);
  const [pending, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = localStorage.getItem(ROLE_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the advisor picked last time is only known in the browser
    if (saved && (VIO_ROLES as readonly string[]).includes(saved)) setRole(saved as VioRole);
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, pending]);

  const pickRole = (r: VioRole) => {
    if (r === role) return;
    setRole(r);
    localStorage.setItem(ROLE_KEY, r);
    newChat();
  };
  const newChat = () => {
    setMessages([]);
    setConversationId(null);
    setError(null);
    setPast(null);
  };

  const send = (question: string, review = false) => {
    const q = question.trim();
    if ((!q && !review) || pending) return;
    setError(null);
    setText("");
    setMessages((m) => [...m, { author: "user", text: review ? t("Monthly review") : q }]);
    start(async () => {
      const r = await ask({ conversationId, role, text: q, page, review });
      if ("error" in r) {
        setError(t.message(r.error));
        return;
      }
      setConversationId(r.conversationId);
      setMessages((m) => [...m, { author: "assistant", text: r.reply }]);
    });
  };

  const showHistory = () =>
    start(async () => {
      setPast(past ? null : await conversations());
    });
  const reopen = (id: number) =>
    start(async () => {
      const c = await openConversation(id);
      if (!c) return;
      if ((VIO_ROLES as readonly string[]).includes(c.role)) setRole(c.role as VioRole);
      setConversationId(c.id);
      setMessages(c.messages);
      setPast(null);
      setError(null);
    });

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-5 end-5 z-40 inline-flex items-center gap-2 rounded-full bg-brand-700 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-brand-900 print:hidden"
      >
        <Sparkles className="size-4" aria-hidden />
        {t("Ask Vio")}
      </button>
    );
  }

  const info = ROLE_INFO[role];
  return (
    <section
      aria-label={t("Ask Vio")}
      className="fixed inset-0 z-50 flex flex-col bg-white shadow-2xl sm:inset-auto sm:bottom-5 sm:end-5 sm:h-[min(42rem,calc(100vh-2.5rem))] sm:w-[26rem] sm:rounded-2xl sm:border sm:border-slate-200 print:hidden"
    >
      <header className="border-b border-slate-100 px-4 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-brand-600" aria-hidden />
          <h2 className="flex-1 text-sm font-semibold text-slate-900">{t("Ask Vio")}</h2>
          <button type="button" onClick={showHistory} title={t("Earlier conversations")} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
            <History className="size-4" aria-hidden />
          </button>
          <button type="button" onClick={newChat} title={t("New conversation")} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
            <Plus className="size-4" aria-hidden />
          </button>
          <button type="button" onClick={() => setOpen(false)} title={t("Close")} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1" role="radiogroup" aria-label={t("Advisor")}>
          {VIO_ROLES.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={r === role}
              onClick={() => pickRole(r)}
              className={`truncate rounded-lg px-2 py-1.5 text-xs font-medium ${r === role ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
            >
              {t(ROLE_INFO[r].label)}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {past ? (
          <div>
            <h3 className="mb-2 text-xs font-semibold text-slate-500 uppercase">{t("Earlier conversations")}</h3>
            {past.length === 0 && <p className="text-sm text-slate-500">{t("No conversations yet.")}</p>}
            <ul className="divide-y divide-slate-100">
              {past.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => reopen(c.id)} className="w-full py-2 text-start hover:bg-slate-50">
                    <div dir="auto" className="truncate text-start text-sm text-slate-900">{c.title}</div>
                    <div className="text-xs text-slate-500">
                      {(VIO_ROLES as readonly string[]).includes(c.role) ? t(ROLE_INFO[c.role as VioRole].label) : c.role} · {t.date(new Date(c.updatedAt))}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            {messages.length === 0 && (
              <div className="space-y-3">
                <p className="text-sm text-slate-600">{t(info.short)}</p>
                <div className="flex flex-col gap-1.5">
                  {info.questions.map((q) => (
                    <button key={q} type="button" onClick={() => send(t(q))} className="rounded-lg border border-slate-200 px-3 py-2 text-start text-sm text-slate-700 hover:border-brand-100 hover:bg-brand-50">
                      {t(q)}
                    </button>
                  ))}
                  {role === "strategy" && (
                    <button type="button" onClick={() => send("", true)} className="rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-start text-sm font-medium text-brand-900 hover:bg-brand-100">
                      {t("Write this month's review")}
                      <span className="block text-xs font-normal text-brand-700">{t("Takes a minute or two, uses the strongest model")}</span>
                    </button>
                  )}
                </div>
              </div>
            )}
            {messages.map((m, i) =>
              m.author === "user" ? (
                <div key={i} className="ms-8 rounded-2xl rounded-ee-sm bg-brand-600 px-3 py-2 text-sm whitespace-pre-wrap text-white">
                  {m.text}
                </div>
              ) : (
                <div key={i} className="me-4 rounded-2xl rounded-es-sm bg-slate-100 px-3 py-2 text-slate-900">
                  <VioText text={m.text} />
                </div>
              ),
            )}
            {pending && !past && messages.length > 0 && messages[messages.length - 1].author === "user" && (
              <div className="me-4 animate-pulse rounded-2xl bg-slate-100 px-3 py-2 text-sm text-slate-500">{t("Vio is looking at the data…")}</div>
            )}
            {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
          </>
        )}
        <div ref={end} />
      </div>

      <form
        className="flex items-end gap-2 border-t border-slate-100 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(text);
            }
          }}
          rows={2}
          maxLength={4000}
          placeholder={t("Ask the {role}…", { role: t(info.label) })}
          className="min-h-[2.5rem] flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
        />
        <button type="submit" disabled={pending || !text.trim()} title={t("Send")} className="rounded-lg bg-brand-600 p-2.5 text-white hover:bg-brand-700 disabled:opacity-40">
          <SendHorizontal className="size-4 rtl:-scale-x-100" aria-hidden />
        </button>
      </form>
      <p className="px-3 pb-2 text-center text-[11px] text-slate-400">{t("Vio only reads your data and can be wrong. Check before acting.")}</p>
    </section>
  );
}
