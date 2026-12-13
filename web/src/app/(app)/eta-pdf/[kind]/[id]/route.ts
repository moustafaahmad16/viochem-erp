import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { documentPdf } from "@/lib/eta/client";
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
      ? await db.invoice.findUnique({ where, select: { number: true, etaUuid: true } })
      : kind === "credit"
        ? await db.creditNote.findUnique({ where, select: { number: true, etaUuid: true } })
        : null;
  if (!doc?.etaUuid) return new Response("This hasn't been sent to the tax authority.", { status: 404 });
  try {
    const pdf = await documentPdf(doc.etaUuid);
    return new Response(pdf, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${doc.number.replace(/[^\w.-]/g, "-")} e-invoice.pdf"`, "Cache-Control": "no-store" },
    });
  } catch (e) {
    return new Response(e instanceof UserError ? e.message : "Couldn't get the PDF from the tax authority. Try again in a few minutes.", { status: 502 });
  }
}
