import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { optionalDate } from "@/app/(app)/ledger/parts";
import { statementDocs } from "../../_docs/statement";
import { PrintPage } from "../../_docs/sheet";

export const metadata = { title: "Statement" };

/** Bilingual customer statement of account (كشف حساب) on A4. */
export default async function PrintStatementPage({ params, searchParams }: PageProps<"/print/statements/[id]">) {
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const [doc] = await statementDocs([id], { from: optionalDate(sp.from), to: optionalDate(sp.to) });
  if (!doc) notFound();
  return <PrintPage>{doc.node}</PrintPage>;
}
