import type { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { db } from "@/lib/db";

/** Best-effort audit trail: a logging failure must never fail the admin action. */
export async function logAdminAction(input: {
  action: string;
  entityType: string;
  entityId: string;
  details?: Prisma.InputJsonValue;
}): Promise<void> {
  try {
    const session = await auth();
    await db.adminAuditLog.create({
      data: {
        adminId: session?.user?.id ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        details: input.details,
      },
    });
  } catch (err) {
    console.error("[admin-audit] Failed to record audit entry", input.action, input.entityId, err);
  }
}
