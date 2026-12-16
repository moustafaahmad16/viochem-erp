import { isDesktop, readConfig } from "@/lib/desktop/config";
import { UserError } from "@/lib/services/errors";
import { serialize, type EtaDocument } from "./document";

/**
 * Talking to the Egyptian Tax Authority. Credentials stay in environment variables, never in the database:
 *   ETA_ENVIRONMENT    "production" or "preprod" (the default, for testing)
 *   ETA_CLIENT_ID      from the ETA portal, under ERP system registration
 *   ETA_CLIENT_SECRET
 *   ETA_SIGNER_URL     optional: a signing service the server can reach, next to the e-seal USB token
 *   ETA_SIGNER_TOKEN   optional password for that service
 *
 * Version 1.0 documents must be signed with the e-seal. Without ETA_SIGNER_URL they are signed in the
 * browser instead, by the VIOCHEM signer running on the computer the token is plugged into.
 *
 * The Windows app keeps the environment, client ID and secret in its desktop.json instead, set from
 * Settings → E-invoice, and runs the signer itself on the computer it is installed on, unless the
 * e-seal is plugged into the computer invoices are sent from; then that one signs in the browser.
 */

const HOSTS = {
  preprod: { id: "https://id.preprod.eta.gov.eg", api: "https://api.preprod.invoicing.eta.gov.eg", portal: "https://preprod.invoicing.eta.gov.eg" },
  production: { id: "https://id.eta.gov.eg", api: "https://api.invoicing.eta.gov.eg", portal: "https://invoicing.eta.gov.eg" },
};

export function etaConfig() {
  const saved = isDesktop() ? readConfig().eta : null;
  const environment = (saved?.environment ?? process.env.ETA_ENVIRONMENT) === "production" ? "production" : "preprod";
  return {
    environment,
    hosts: HOSTS[environment],
    clientId: saved?.clientId || process.env.ETA_CLIENT_ID || "",
    clientSecret: saved?.clientSecret || process.env.ETA_CLIENT_SECRET || "",
    signerUrl: process.env.ETA_SIGNER_URL ?? "",
    signerToken: process.env.ETA_SIGNER_TOKEN ?? "",
    sealOn: saved?.sealOn === "sender" ? "sender" : "here",
  } as const;
}

/** Where signatures come from: none for version 0.9, a service the server calls, or the signer next to the browser. */
export function signingMode(version: string): "none" | "server" | "browser" {
  if (version === "0.9") return "none";
  if (isDesktop() && readConfig().eta.sealOn === "sender") return "browser";
  return etaConfig().signerUrl ? "server" : "browser";
}

/** Link anyone can open to see the document on the ETA portal. */
export const shareUrl = (uuid: string, longId: string) => `${etaConfig().hosts.portal}/print/documents/${uuid}/share/${longId}`;

async function call(url: string, init: RequestInit) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new UserError(`Couldn't reach the tax authority (${(e as Error).message}). Try again in a few minutes.`);
  }
}

export async function accessToken(): Promise<string> {
  const c = etaConfig();
  if (!c.clientId || !c.clientSecret) {
    throw new UserError(
      isDesktop()
        ? "The ETA client ID and secret aren't set. Enter them under Settings, E-invoice."
        : "The ETA client ID and secret aren't set. Add ETA_CLIENT_ID and ETA_CLIENT_SECRET in Vercel.",
    );
  }
  const res = await call(`${c.hosts.id}/connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret, scope: "InvoicingAPI" }),
  });
  if (!res.ok) throw new UserError(`The tax authority refused the login (${res.status}). Check ETA_CLIENT_ID and ETA_CLIENT_SECRET.`);
  return (await res.json()).access_token;
}

/** The issuer signature for a version 1.0 document, from the signing service that holds the e-seal. */
export async function sign(doc: EtaDocument): Promise<string | null> {
  if (doc.documentTypeVersion === "0.9") return null;
  const c = etaConfig();
  if (!c.signerUrl) throw new UserError("Version 1.0 invoices must be signed with VIOCHEM's e-seal. Set ETA_SIGNER_URL to the signing service, or use version 0.9 while testing.");
  let res: Response;
  try {
    res = await fetch(c.signerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.signerToken}` },
      body: JSON.stringify({ serialized: serialize(doc) }),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new UserError(
      isDesktop()
        ? "The e-seal signer isn't running. Plug in the USB token, then choose Start e-seal signer in the app's E-invoice menu."
        : "Couldn't reach the signing service at ETA_SIGNER_URL.",
    );
  }
  if (!res.ok) throw new UserError(`The signing service failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).signature;
}

export type SubmitResult = { accepted: { uuid: string; longId: string; internalId: string }[]; rejected: { internalId: string; error: unknown }[]; submissionId: string | null; status: number; body: unknown };

export async function submit(documents: object[]): Promise<SubmitResult> {
  const res = await call(`${etaConfig().hosts.api}/api/v1.0/documentsubmissions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await accessToken()}` },
    body: JSON.stringify({ documents }),
  });
  const body = await res.json().catch(() => null);
  return {
    accepted: body?.acceptedDocuments ?? [],
    rejected: body?.rejectedDocuments ?? [],
    submissionId: body?.submissionId ?? body?.submissionUUID ?? null,
    status: res.status,
    body,
  };
}

/** ETA's current verdict on a document: Submitted, Valid, Invalid, Rejected or Cancelled. */
export async function documentStatus(uuid: string): Promise<{ status: string; errors: unknown }> {
  const res = await call(`${etaConfig().hosts.api}/api/v1.0/documents/${uuid}/details`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  if (!res.ok) throw new UserError(`The tax authority couldn't find that document (${res.status}).`);
  const body = await res.json();
  return { status: body.status, errors: body.validationResults };
}

/** The tax authority's own printout of a document, as PDF. Ready a few seconds after it was sent. */
export async function documentPdf(uuid: string): Promise<ArrayBuffer> {
  const c = etaConfig();
  const auth = { Authorization: `Bearer ${await accessToken()}` };
  const pdf = (version: string) => call(`${c.hosts.api}/api/${version}/documents/${uuid}/pdf`, { headers: { ...auth, "Accept-Language": "ar" } });
  let res = await pdf("v1.0");
  // ETA's own Postman collection asks for the printout on /api/v1/, so try that before giving up.
  if (res.status === 404) res = await pdf("v1");
  if (res.ok) return res.arrayBuffer();
  if (res.status === 400) throw new UserError("The tax authority is still checking it. Try again in a minute.");
  console.error(`ETA printout of ${uuid} failed (${res.status}): ${(await res.text().catch(() => "")).slice(0, 500)}`);
  if (res.status === 404) {
    // Say why: ETA answers 404 when it has no such document for this taxpayer, usually because the
    // document was sent while VIOCHEM was connected to the other ETA system (test or live).
    const details = await call(`${c.hosts.api}/api/v1.0/documents/${uuid}/details`, { headers: auth });
    if (details.status === 404) {
      throw new UserError(
        c.environment === "production"
          ? "The tax authority's live system has no document with this ID. It was probably sent while VIOCHEM was connected to the test system. Send it again from the live system."
          : "The tax authority's test system has no document with this ID. VIOCHEM is connected to the test system: switch the e-invoice environment to live (production).",
      );
    }
    if (details.ok) throw new UserError("The tax authority has this document but didn't give its PDF. Open it on the ETA portal and print it from there.");
  }
  throw new UserError(`The tax authority didn't give the PDF (${res.status}).`);
}

export async function cancelDocument(uuid: string, reason: string) {
  const res = await call(`${etaConfig().hosts.api}/api/v1.0/documents/state/${uuid}/state`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await accessToken()}` },
    body: JSON.stringify({ status: "cancelled", reason }),
  });
  if (!res.ok) throw new UserError(`The tax authority didn't cancel it (${res.status}): ${(await res.text()).slice(0, 300)}`);
}
