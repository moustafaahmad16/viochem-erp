import { getT } from "@/i18n/server";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { buildConfirmSheet, confirmRows, lastCosts } from "@/lib/rfq/confirm-sheet";

/** The products on the request A to Z, with the quantity and what each cost last time: a rough cost of the order before asking suppliers. */
export async function GET(_: Request, { params }: RouteContext<"/rfqs/[id]/confirm-sheet">) {
  if (!(await currentUser())) return new Response("Sign in first", { status: 401 });
  const id = Number((await params).id);
  const rfq = Number.isInteger(id) ? await db.rfq.findUnique({ where: { id }, include: { lines: { include: { item: true } } } }) : null;
  if (!rfq) return new Response("Not found", { status: 404 });
  const t = await getT();
  const rows = confirmRows(rfq.lines, await lastCosts(rfq.lines.map((l) => l.itemId)));
  const file = await buildConfirmSheet(rfq, rows, t);
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="VIOCHEM ${rfq.number} confirmation.xlsx"`,
    },
  });
}
