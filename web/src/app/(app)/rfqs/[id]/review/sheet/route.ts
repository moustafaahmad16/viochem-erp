import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { buildReviewSheet, reviewRows } from "@/lib/rfq/review-sheet";
import { analyseRfq } from "@/lib/services/rfq";

/** The products about to be ordered, with their cost and the quantity asked for, cheapest first. */
export async function GET(_: Request, { params }: RouteContext<"/rfqs/[id]/review/sheet">) {
  if (!(await currentUser())) return new Response("Sign in first", { status: 401 });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || !(await db.rfq.count({ where: { id } }))) return new Response("Not found", { status: 404 });
  const a = await analyseRfq(id);
  const cas = new Map(a.rfq.lines.map((l) => [l.id, l.item.casNumber]));
  const file = await buildReviewSheet(a.rfq, reviewRows(a.lines.map((l) => ({ ...l, cas: cas.get(l.lineId) ?? null }))));
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="VIOCHEM ${a.rfq.number} review.xlsx"`,
    },
  });
}
