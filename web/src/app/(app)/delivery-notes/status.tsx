import type { DeliveryNoteStatus } from "@prisma/client";
import { Badge } from "@/components/ui";
import { Tr } from "@/i18n/switch";

export function DeliveryNoteStatusBadge({ status }: { status: DeliveryNoteStatus }) {
  if (status === "INVOICED") return <Badge color="green"><Tr>Invoiced</Tr></Badge>;
  if (status === "DRAFT") return <Badge color="gray"><Tr>Draft</Tr></Badge>;
  if (status === "CANCELLED") return <Badge color="red"><Tr>Cancelled</Tr></Badge>;
  return <Badge color="amber"><Tr>Not invoiced yet</Tr></Badge>;
}
