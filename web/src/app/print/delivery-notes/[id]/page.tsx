import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadDocs } from "../../_docs/registry";
import { PrintPage } from "../../_docs/sheet";

export const metadata = { title: "Delivery note" };

/** Bilingual (English / Arabic) delivery note (إذن تسليم) on A4. No prices: it goes with the goods. */
export default async function PrintDeliveryNotePage({ params }: PageProps<"/print/delivery-notes/[id]">) {
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const [doc] = await loadDocs("delivery-notes", [id]);
  if (!doc) notFound();
  return <PrintPage>{doc.node}</PrintPage>;
}
