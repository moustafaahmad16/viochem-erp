import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { currentUser, SESSION_COOKIE } from "@/lib/auth";
import { toInputDate, today } from "@/lib/dates";
import { renderPdfs } from "@/lib/print/pdf";
import { safeFileName, uniqueNames, zipFiles } from "@/lib/print/zip";
import { isPrintable, loadDocs, parseIds } from "../../../_docs/registry";

/**
 * The chosen documents as PDF: ?ids=3,1,2&mode=one for all of them in one file (each on its own
 * page), or mode=separate for a file each, in a zip. Answers 501 when this server can't make PDFs.
 */
export async function GET(req: NextRequest, { params }: RouteContext<"/print/bulk/[kind]/pdf">) {
  if (!(await currentUser())) return Response.json({ error: "Sign in first." }, { status: 401 });
  const { kind } = await params;
  if (!isPrintable(kind)) return Response.json({ error: "Not found." }, { status: 404 });
  const docs = await loadDocs(kind, parseIds(req.nextUrl.searchParams.get("ids")));
  if (docs.length === 0) return Response.json({ error: "None of these can be printed." }, { status: 404 });
  const separate = req.nextUrl.searchParams.get("mode") === "separate" && docs.length > 1;

  const session = (await cookies()).get(SESSION_COOKIE);
  const page = (ids: number[]) => `/print/bulk/${kind}?ids=${ids.join(",")}`;
  const paths = separate ? docs.map((d) => page([d.id])) : [page(docs.map((d) => d.id))];
  const origin = process.env.VIOCHEM_INTERNAL_URL || req.nextUrl.origin;
  let pdfs: Buffer[] | null;
  try {
    pdfs = await renderPdfs(origin, paths, { name: SESSION_COOKIE, value: session?.value ?? "" });
  } catch (e) {
    console.error("PDF failed", e);
    return Response.json({ error: "The PDF couldn't be made. Try again, or use Print and save as PDF." }, { status: 500 });
  }
  if (!pdfs) return Response.json({ error: "PDF downloads work in the Windows app. Here, use Print and choose Save as PDF." }, { status: 501 });

  const stamp = toInputDate(today());
  if (separate) {
    const names = uniqueNames(docs.map((d) => d.name), "pdf");
    const zip = await zipFiles(names.map((name, i) => ({ name, data: pdfs[i] })));
    return file(zip, `${kind} ${stamp}.zip`, "application/zip");
  }
  return file(pdfs[0], docs.length === 1 ? `${safeFileName(docs[0].name)}.pdf` : `${kind} ${stamp}.pdf`, "application/pdf");
}

function file(data: Buffer, name: string, type: string) {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
