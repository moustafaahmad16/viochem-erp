import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadDocs } from "../../_docs/registry";
import { PrintPage } from "../../_docs/sheet";

export const metadata = { title: "Invoice" };

/** Bilingual (English / Arabic) tax invoice on A4. */
export default async function PrintInvoicePage({ params }: PageProps<"/print/invoices/[id]">) {
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const [doc] = await loadDocs("invoices", [id]);
  if (!doc) notFound();
  return <PrintPage>{doc.node}</PrintPage>;
}
