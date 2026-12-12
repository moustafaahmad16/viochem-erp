"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { etaRedateToday, etaSend, etaTextToSign } from "@/app/(app)/eta-actions";
import { useT } from "@/i18n/client";
import { LOCAL_SIGNER, START_SIGNER } from "@/lib/eta/local";
import type { FormState } from "./forms";
import { buttonClass } from "./ui";

/** Whether the e-seal signer answers on this computer. */
async function signerRunning() {
  try {
    return (await fetch(`${LOCAL_SIGNER}/status`, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

/**
 * Open the signer through the link it registered on this computer. The browser asks the first time;
 * ticking "Always allow" there makes it start without asking from then on.
 */
function startSigner() {
  window.location.assign(START_SIGNER);
}

/** Wait up to a minute and a half for the signer to start: it waits for the PIN before it answers. */
async function waitForSigner() {
  for (let i = 0; i < 45; i++) {
    if (await signerRunning()) return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/**
 * Sends an invoice or credit note to the tax authority. When the e-seal is plugged into this computer,
 * the VIOCHEM signer running here signs the document first; the server checks it signed the right one.
 */
export function EtaSend({ kind, id, number, again, mode, oldDate }: { kind: "invoice" | "credit"; id: number; number: string; again: boolean; mode: "none" | "server" | "browser"; oldDate?: { date: string; today: string } }) {
  const t = useT();
  const router = useRouter();
  const [state, setState] = useState<FormState>();
  const [step, setStep] = useState<string | null>(null);

  const [signerDown, setSignerDown] = useState(false);

  async function sign(): Promise<{ serialized: string; signature: string } | FormState> {
    setStep("Preparing…");
    const prep = await etaTextToSign(kind, id);
    if ("error" in prep) return { error: prep.error };
    if (!(await signerRunning())) {
      // Started when Send was pressed: give it time to find the token and for the PIN to be typed.
      setStep("Starting VIOCHEM signer… Type the e-seal PIN if it asks.");
      if (!(await waitForSigner())) {
        setSignerDown(true);
        return { error: "The e-seal signer isn't running on this computer. Start VIOCHEM signer, then send again." };
      }
    }
    setStep("Signing with the e-seal…");
    let res: Response;
    try {
      res = await fetch(`${LOCAL_SIGNER}/sign`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ serialized: prep.serialized, label: prep.number }) });
    } catch {
      setSignerDown(true);
      return { error: "The e-seal signer isn't running on this computer. Start VIOCHEM signer, then send again." };
    }
    const body = (await res.json().catch(() => ({}))) as { signature?: string; error?: string };
    if (!res.ok || !body.signature) return { error: `The e-seal signer couldn't sign it: ${body.error ?? res.status}` };
    return { serialized: prep.serialized, signature: body.signature };
  }

  /**
   * ETA refuses invoices issued too long before they are sent. An invoice dated before today is moved
   * to today first, keeping its number, unless the user chooses to send it with its own date.
   */
  function choose(): "send" | "redate" | null {
    if (!oldDate) return window.confirm(t("Send {number} to the tax authority?", { number })) ? "send" : null;
    if (window.confirm(t("{number} is dated {date}. The tax authority refuses invoices with old dates. Change its date to today, {today}, and send it?", { number, ...oldDate }))) return "redate";
    return window.confirm(t("Send {number} with its own date, {date}?", { number, date: oldDate.date })) ? "send" : null;
  }

  async function send() {
    // Start the signer straight away, while the browser still counts this as the click on Send:
    // it asks for the PIN while the questions below are answered.
    if (mode === "browser" && !(await signerRunning())) startSigner();
    const choice = choose();
    if (!choice) return;
    setState(undefined);
    setSignerDown(false);
    try {
      if (choice === "redate") {
        setStep("Changing the date…");
        const moved = await etaRedateToday(id);
        if (moved?.error) return setState(moved);
      }
      let signed = null;
      if (mode === "browser") {
        const result = await sign();
        if (!result || !("signature" in result)) return setState(result);
        signed = result;
      }
      setStep("Sending…");
      setState(await etaSend(kind, id, signed));
    } catch {
      setState({ error: "Something went wrong. Please try again." });
    } finally {
      setStep(null);
      // Shows the new date too when the invoice was moved but sending stopped.
      router.refresh();
    }
  }

  return (
    <div>
      {state?.error && <div role="alert" className="mb-4 whitespace-pre-line rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{t.message(state.error)}</div>}
      {signerDown && (
        <p className="mb-4 text-sm">
          <a href={START_SIGNER} className="font-medium text-brand-700 hover:underline">{t("Start VIOCHEM signer")}</a>
          <span className="block text-xs text-slate-500">{t("Works once VIOCHEM signer has been opened on this computer. Download it from E-invoice settings.")}</span>
        </p>
      )}
      {state?.ok && <div role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t.message(state.ok)}</div>}
      <button type="button" disabled={!!step} onClick={send} className={buttonClass("primary")}>
        {step ? t(step) : again ? t("Send again") : t("Send to ETA")}
      </button>
      {mode === "browser" && !step && <p className="mt-2 text-xs text-slate-500">{t("Signed by the e-seal on this computer. VIOCHEM signer must be running.")}</p>}
    </div>
  );
}
