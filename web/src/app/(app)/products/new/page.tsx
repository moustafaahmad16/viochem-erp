import { ActionForm } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { getT } from "@/i18n/server";
import { db } from "@/lib/db";
import { nextCode } from "@/lib/names";
import { createItem } from "../actions";
import { ItemFields } from "../item-form";
import { getIndustry } from "@/lib/services/industry";

export async function generateMetadata() {
  return { title: (await getT())("New product") };
}

export default async function NewProductPage() {
  const t = await getT();
  const industry = await getIndustry();
  const code = nextCode((await db.item.findMany({ select: { code: true } })).map((i) => i.code), industry.codePrefix);
  return (
    <>
      <PageHeader title={t("New product")} back={{ href: "/products", label: t("Products") }} />
      <Card>
        <ActionForm action={createItem}>
          <ItemFields code={code} t={t} industry={industry} />
        </ActionForm>
      </Card>
    </>
  );
}
