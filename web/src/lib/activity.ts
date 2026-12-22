import "server-only";
import { currentUser } from "@/lib/auth";
import { recordActivity, type ActivityEntry, type ActivityKind } from "@/lib/services/activity";

/**
 * Notes in the admin page's activity log that the signed-in user did something:
 *   await logActivity("Posted invoice", "invoice", id)
 * Call it after the step has worked. It never throws, so it can't undo the step.
 */
export async function logActivity(action: string, kind?: ActivityKind, id?: number | null, more?: Pick<ActivityEntry, "ref" | "detail">) {
  const user = await currentUser().catch(() => null);
  await recordActivity(user ? { id: user.id, name: user.name } : null, { action, kind, id, ...more });
}
