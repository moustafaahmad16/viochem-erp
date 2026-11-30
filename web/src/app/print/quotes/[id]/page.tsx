import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadDocs } from "../../_docs/registry";
import { PrintPage } from "../../_docs/sheet";

export const metadata = { title: "Quotation" };

/** Bilingual (English / Arabic) quotation on A4. */
export default async function PrintQuotePage({ params }: PageProps<"/print/quotes/[id]">) {
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const [doc] = await loadDocs("quotes", [id]);
  if (!doc) notFound();
  return <PrintPage>{doc.node}</PrintPage>;
}
