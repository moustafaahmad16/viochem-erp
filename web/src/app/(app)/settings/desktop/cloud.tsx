import { revalidatePath } from "next/cache";
import QRCode from "qrcode";
import { ActionForm, Field, Submit, type FormState } from "@/components/forms";
import { Card, PageHeader, Table } from "@/components/ui";
import { fail } from "@/lib/actions";
import { getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/auth";
import { backupNow, listBackups } from "@/lib/desktop/backup";
import { uploadToBucket } from "@/lib/desktop/bucket";
import { restartSoon, stageRestore } from "@/lib/desktop/cloud";
import { offsiteStatus } from "@/lib/desktop/offsite";
import { UserError } from "@/lib/services/errors";

async function backup(): Promise<FormState> {
  "use server";
  await requireAdmin();
  try {
    await backupNow();
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/settings/desktop");
  return { ok: "Backed up." };
}

async function restore(_: FormState, fd: FormData): Promise<FormState> {
  "use server";
  await requireAdmin();
  try {
    const file = fd.get("backup");
    if (!(file instanceof File) || !file.size) throw new UserError("Choose a backup file.");
    await stageRestore(Buffer.from(await file.arrayBuffer()));
  } catch (e) {
    return fail(e);
  }
  restartSoon();
  return { ok: "Restoring. VIOCHEM restarts with the backup's data: wait a minute, then sign in again with a user from the backup." };
}

async function copyNow(): Promise<FormState> {
  "use server";
  await requireAdmin();
  try {
    await uploadToBucket(listBackups()[0]?.path ?? (await backupNow()).path);
  } catch (e) {
    revalidatePath("/settings/desktop");
    return { error: e instanceof Error ? e.message : String(e) };
  }
  revalidatePath("/settings/desktop");
  revalidatePath("/");
  return { ok: "Copied the newest backup to the off-site folder." };
}

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Sharing and backups when VIOCHEM runs online (VIOCHEM_CLOUD) instead of in the Windows app. */
export async function CloudSettings() {
  await requireAdmin();
  const t = await getT();
  const backups = listBackups();
  const time = (d: Date) => `${t.date(d)} ${d.toTimeString().slice(0, 5)} UTC`;
  const offsite = offsiteStatus();
  const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
  const url = domain ? `https://${domain}` : null;
  const qr = url ? await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" }) : null;
  return (
    <>
      <PageHeader title={t("Sharing and backups")} subtitle={t("VIOCHEM runs online and keeps its data on the server")} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={t("Open it anywhere")}>
          <p className="text-sm text-slate-600">{t("Any computer or phone with internet can open VIOCHEM in its browser, at:")}</p>
          {url && (
            <>
              <p className="mt-3 text-sm font-medium" dir="ltr">
                <a href={url} className="text-brand-700 underline">{url}</a>
              </p>
              <div className="mt-4 flex flex-col items-center gap-2">
                <div className="w-44" dangerouslySetInnerHTML={{ __html: qr ?? "" }} />
                <p className="text-xs text-slate-500">{t("Scan with the phone's camera to open VIOCHEM.")}</p>
              </div>
            </>
          )}
          <p className="mt-3 text-xs text-slate-500">{t("Everyone signs in with their own user and sees the same data. This copy is separate from the Windows app: enter each thing in one of them only.")}</p>
        </Card>
        <Card title={t("Backups")} className="lg:col-span-2" actions={<ActionForm action={backup} className=""><Submit variant="secondary">{t("Back up now")}</Submit></ActionForm>}>
          <p className="text-sm text-slate-600">
            {t("A full copy is saved on the server once a day, and before every update or restore. The off-site copy below keeps one outside Railway too, and any backup can be downloaded.")}
          </p>
          <ActionForm action={restore} className="mt-4 grid gap-3 sm:grid-cols-4 sm:items-end">
            <Field label={t("Restore from backup")} name="backup" type="file" accept=".db" required className="sm:col-span-3" hint={t("A .db backup from the Windows app or from this page, up to 15 MB. All data here is replaced by the backup's; a copy of it as it is now is saved first.")} />
            <div><Submit variant="danger" confirm="Replace all data here with this backup?">{t("Restore")}</Submit></div>
          </ActionForm>
        </Card>
        <Card
          title={t("Off-site copy")}
          className="lg:col-span-3"
          actions={offsite.state !== "off" && <ActionForm action={copyNow} className=""><Submit variant="secondary">{t("Copy now")}</Submit></ActionForm>}
        >
          <p className="text-sm text-slate-600">
            {t("Each daily backup is also uploaded to a storage bucket outside Railway (Cloudflare R2 or any S3-compatible storage), so a copy is safe even if Railway loses this server's disk. The last 14 days and one backup a month for a year are kept there.")}
          </p>
          {offsite.state === "off" ? (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
              {t("Off. To turn it on, add BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY to the service's variables in Railway.")}
            </p>
          ) : (
            <div className={`mt-3 rounded-lg px-3 py-2 text-sm ${offsite.state === "stale" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-900"}`}>
              <p className="font-medium" dir="auto">{t("Bucket: {bucket}", { bucket: offsite.dir })}</p>
              <p className="mt-1">{offsite.lastCopyAt ? t("Last off-site copy: {when}", { when: time(offsite.lastCopyAt) }) : t("No off-site copy made yet.")}</p>
              {offsite.error && <p className="mt-1">{t("The last try failed: {error}", { error: t.message(offsite.error) })}</p>}
            </div>
          )}
        </Card>
        <Card padded={false} className="lg:col-span-3">
          <Table head={<tr><th>{t("Backup")}</th><th>{t("Saved")}</th><th className="text-end">{t("Size")}</th><th></th></tr>} empty={t("No backups yet.")}>
            {backups.map((b) => (
              <tr key={b.name}>
                <td dir="ltr">{b.name}</td>
                <td>{time(b.at)}</td>
                <td className="text-end" dir="ltr">{size(b.size)}</td>
                <td className="text-end">
                  <a href={`/settings/desktop/backups/${b.name}`} download className="text-brand-700 underline">{t("Download")}</a>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
