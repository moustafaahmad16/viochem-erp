import { Fragment } from "react";
import { notFound } from "next/navigation";
import { getT } from "@/i18n/server";
import { requireUser } from "@/lib/auth";
import { isPrintable, loadDocs, parseIds, PRINTABLE } from "../../_docs/registry";
import { PrintPage } from "../../_docs/sheet";

export async function generateMetadata({ params }: PageProps<"/print/bulk/[kind]">) {
  const t = await getT();
  const { kind } = await params;
  return { title: isPrintable(kind) ? t(PRINTABLE[kind].title) : "VIOCHEM" };
}

/**
 * Several documents of one kind, one after the other, each on its own A4 page: printing this
 * (or saving it as PDF) gives them all in one go. /print/bulk/invoices?ids=3,1,2
 */
export default async function PrintBulkPage({ params, searchParams }: PageProps<"/print/bulk/[kind]">) {
  await requireUser();
  const { kind } = await params;
  if (!isPrintable(kind)) notFound();
  const docs = await loadDocs(kind, parseIds((await searchParams).ids));
  if (docs.length === 0) notFound();
  return (
    <PrintPage>
      {docs.map((d) => (
        <Fragment key={d.id}>{d.node}</Fragment>
      ))}
    </PrintPage>
  );
}

