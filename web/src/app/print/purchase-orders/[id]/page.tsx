import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadDocs } from "../../_docs/registry";
import { PrintPage } from "../../_docs/sheet";

export const metadata = { title: "Purchase order" };

/** Bilingual (English / Arabic) purchase order to send to the supplier, on A4. */
export default async function PrintPurchaseOrderPage({ params }: PageProps<"/print/purchase-orders/[id]">) {
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const [doc] = await loadDocs("purchase-orders", [id]);
  if (!doc) notFound();
  return <PrintPage>{doc.node}</PrintPage>;
}
