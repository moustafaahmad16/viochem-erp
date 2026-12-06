import { readFileSync } from "node:fs";
import { requireAdmin } from "@/lib/auth";
import { listBackups } from "@/lib/desktop/backup";
import { isCloud } from "@/lib/desktop/config";

/** Downloads one of the server's backups, online only (VIOCHEM_CLOUD), so a copy can be kept off the server. */
export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  await requireAdmin();
  if (!isCloud()) return new Response("Not found", { status: 404 });
  const { name } = await params;
  const backup = listBackups().find((b) => b.name === name);
  if (!backup) return new Response("Not found", { status: 404 });
  return new Response(readFileSync(backup.path), {
    headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${backup.name}"`, "Cache-Control": "no-store" },
  });
}
