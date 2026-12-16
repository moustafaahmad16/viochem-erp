import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { documentPdf, shareUrl } from "@/lib/eta/client";
import { getT } from "@/i18n/server";
import { UserError } from "@/lib/services/errors";

/**
 * The tax authority's own PDF of an invoice or credit note VIOCHEM sent, fetched from ETA when asked,
 * so it can go to the customer without logging in to the ETA portal.
 */
export async function GET(_req: Request, { params }: RouteContext<"/eta-pdf/[kind]/[id]">) {
  if (!(await currentUser())) return new Response("Sign in first", { status: 401 });
  const { kind, id } = await params;
  const where = { id: Number(id) };
  if (!Number.isInteger(where.id)) return new Response("Not found", { status: 404 });
  const doc =
    kind === "invoice"
      ? await db.invoice.findUnique({ where, select: { number: true, etaUuid: true, etaLongId: true } })
      : kind === "credit"
        ? await db.creditNote.findUnique({ where, select: { number: true, etaUuid: true, etaLongId: true } })
        : null;
  if (!doc?.etaUuid) return new Response("This hasn't been sent to the tax authority.", { status: 404 });
  try {
    const pdf = await documentPdf(doc.etaUuid);
    return new Response(pdf, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${doc.number.replace(/[^\w.-]/g, "-")} e-invoice.pdf"`, "Cache-Control": "no-store" },
    });
  } catch (e) {
    // A short page rather than bare text, with the ETA portal link so the printout can still be had from there.
    const t = await getT();
    const message = t.message(e instanceof UserError ? e.message : "Couldn't get the PDF from the tax authority. Try again in a few minutes.");
    const portal = doc.etaLongId ? shareUrl(doc.etaUuid, doc.etaLongId) : null;
    const html = `<!DOCTYPE html><html lang="${t.lang}" dir="${t.lang === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(t("Couldn't get the e-invoice PDF"))}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;color:#0f172a;line-height:1.5">
<h1 style="font-size:1.1rem">${escape(t("Couldn't get the e-invoice PDF"))} · ${escape(doc.number)}</h1>
<p style="background:#fef2f2;color:#991b1b;padding:.75rem;border-radius:.5rem;white-space:pre-line">${escape(message)}</p>
${portal ? `<p><a href="${escape(portal)}" style="color:#1d4ed8;font-weight:600">${escape(t("Open on the ETA portal"))}</a></p>` : ""}
</body></html>`;
    return new Response(html, { status: 502, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
