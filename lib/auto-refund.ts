import { db } from "@/lib/db";
import { refundTransaction } from "@/lib/payway";
import { refundOnlinePayOrder, OnlinePayRefundError } from "@/lib/onlinepay";
import { queueRefundReceipt } from "@/lib/email-outbox";

export type AutoRefundResult = "refunded" | "needs_manual" ;

/**
 * Refunds a paid-but-unfulfillable order (CANCELLED + refundRequested, e.g.
 * payment approved but stock gone). Never throws: any uncertain outcome leaves
 * the order flagged `refundRequested` for the admin refund tool, which can
 * safely retry because provider refunds use deterministic idempotency keys.
 */
export async function autoRefundCancelledOrder(orderId: string): Promise<AutoRefundResult> {
  try {
    const order = await db.order.findUnique({ where: { id: orderId } });
    if (!order || order.status !== "CANCELLED" || !order.paywayTransactionId || order.refundAmount) return "needs_manual";

    const claimed = await db.order.updateMany({
      where: { id: orderId, status: "CANCELLED", refundProcessing: false, refundAmount: null },
      data: { refundProcessing: true, refundAttemptAmount: order.total, refundAttemptRestoreStock: false },
    });
    if (!claimed.count) return "needs_manual";

    let refundId: string;
    try {
      const txn = order.paywayTransactionId.startsWith("ONLINEPAY:")
        ? await refundOnlinePayOrder({ checkoutId: order.paywayTransactionId.slice(10), orderId, orderTotal: order.total, amount: order.total, refundedBefore: 0 })
        : await refundTransaction({ parentTransactionId: order.paywayTransactionId, principalAmount: order.total, orderNumber: order.id });
      if (txn.status !== "approved" && txn.status !== "approved*") {
        if (txn.status === "declined" || txn.status === "voided") await db.order.update({ where: { id: orderId }, data: { refundProcessing: false } });
        return "needs_manual";
      }
      refundId = String(txn.transactionId);
    } catch (err) {
      if (err instanceof OnlinePayRefundError && err.safeToRetry) {
        await db.order.update({ where: { id: orderId }, data: { refundProcessing: false } }).catch(() => {});
      }
      console.error(`[auto-refund] Provider refund not confirmed for order ${orderId}`, err);
      return "needs_manual";
    }

    await db.$transaction(async (tx) => {
      const done = await tx.order.updateMany({
        where: { id: orderId, refundProcessing: true, refundAmount: null },
        data: {
          status: "REFUNDED", refundRequested: true, refundAmount: order.total, refundedAt: new Date(),
          paywayRefundId: refundId, refundProcessing: false,
        },
      });
      if (done.count) await queueRefundReceipt(tx, orderId, Math.round(order.total * 100), order.total, true, false);
    });
    return "refunded";
  } catch (err) {
    console.error(`[auto-refund] Unexpected failure for order ${orderId}`, err);
    return "needs_manual";
  }
}
