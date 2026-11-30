import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadDocs } from "../../_docs/registry";
import { PrintPage } from "../../_docs/sheet";

export const metadata = { title: "Statement" };

/** Bilingual customer statement of account (كشف حساب) on A4. */
export default async function PrintStatementPage({ params }: PageProps<"/print/statements/[id]">) {
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const [doc] = await loadDocs("statements", [id]);
  if (!doc) notFound();
  return <PrintPage>{doc.node}</PrintPage>;
}
