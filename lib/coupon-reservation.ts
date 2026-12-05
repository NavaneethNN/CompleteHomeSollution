import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { canSafelyAbandonPendingOrder } from "@/lib/pending-order";

export async function releaseCouponReservationInTransaction(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<boolean> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: { couponId: true, couponReserved: true },
  });
  if (!order?.couponId || !order.couponReserved) return false;
  const released = await tx.order.updateMany({
    where: { id: orderId, couponReserved: true },
    data: { couponReserved: false },
  });
  if (!released.count) return false;
  await tx.coupon.updateMany({
    where: { id: order.couponId, usageCount: { gt: 0 } },
    data: { usageCount: { decrement: 1 } },
  });
  await tx.userCoupon.deleteMany({ where: { orderId } });
  return true;
}

export async function releaseCouponReservation(orderId: string): Promise<boolean> {
  return db.$transaction((tx) => releaseCouponReservationInTransaction(tx, orderId));
}

/**
 * Releases reserved coupons and marks abandoned PENDING orders (> 30 mins) as CANCELLED.
 */
export async function cleanupStalePendingCouponReservations(
  couponId?: string | null,
  userId?: string | null
): Promise<number> {
  if (typeof db.order?.findMany !== "function") return 0;
  const staleCutoff = new Date(Date.now() - 30 * 60 * 1000); // 30 minutes
  const staleOrders = await db.order.findMany({
    where: {
      status: "PENDING",
      couponReserved: true,
      createdAt: { lt: staleCutoff },
      ...(couponId ? { couponId } : {}),
      ...(userId ? { userId } : {}),
    },
    select: { id: true, paywayTransactionId: true },
  });

  let cancelled = 0;
  for (const order of staleOrders) {
    // Never cancel an order the customer may already have paid for.
    if (!(await canSafelyAbandonPendingOrder(order))) continue;
    const done = await db.$transaction(async (tx) => {
      const changed = await tx.order.updateMany({
        where: { id: order.id, status: "PENDING" },
        data: { status: "CANCELLED" },
      });
      if (!changed.count) return false;
      await releaseCouponReservationInTransaction(tx, order.id);
      return true;
    });
    if (done) cancelled++;
  }

  return cancelled;
}

/**
 * How many times this customer has used a coupon. Accounts are counted through
 * UserCoupon; guests (who have no account) through their non-cancelled orders
 * for the same email address, so a per-customer limit also binds guest checkout.
 */
export async function countCouponUsesForCustomer(
  client: Pick<Prisma.TransactionClient, "userCoupon" | "order">,
  couponId: string,
  userId?: string | null,
  guestEmail?: string | null
): Promise<number> {
  if (userId) return client.userCoupon.count({ where: { userId, couponId } });
  const email = guestEmail?.trim().toLowerCase();
  if (!email) return 0;
  return client.order.count({
    where: { couponId, guestEmail: email, status: { notIn: ["CANCELLED"] } },
  });
}
