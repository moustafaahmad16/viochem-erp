import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadDocs } from "../../_docs/registry";
import { PrintPage } from "../../_docs/sheet";

export const metadata = { title: "Credit note" };

/** Bilingual (English / Arabic) credit note on A4. */
export default async function PrintCreditNotePage({ params }: PageProps<"/print/credit-notes/[id]">) {
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const [doc] = await loadDocs("credit-notes", [id]);
  if (!doc) notFound();
  return <PrintPage>{doc.node}</PrintPage>;
}
