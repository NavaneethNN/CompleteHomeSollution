import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { refundTransaction } from "@/lib/payway";
import { getOnlinePayCheckout, onlinePayPaymentSucceeded, refundOnlinePayOrder, OnlinePayRefundError } from "@/lib/onlinepay";
import { configuredPaymentGateway } from "@/lib/payment-gateway-selection";
import { refundOrderMembership } from "@/lib/membership";
import { queueRefundReceipt, queueRefundRequest, processDueEmailJobs } from "@/lib/email-outbox";
import { releaseCouponReservationInTransaction } from "@/lib/coupon-reservation";
import { verifyGuestOrderToken, verifyOrderReturnToken } from "@/lib/order-access";

// Statuses where we auto-refund immediately (order not yet shipped)
const AUTO_REFUND_STATUSES = ["PAID", "CONFIRMED", "PROCESSING"];
// Statuses where we can only request a refund (admin decides)
const REFUND_REQUEST_STATUSES = ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];
// Statuses that cannot be cancelled at all
const NON_CANCELLABLE_STATUSES = ["CANCELLED", "REFUNDED"];

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    const { id: orderId } = await params;
    const body = await req.json().catch(() => ({}));
    const reason = typeof body?.reason === "string" ? body.reason.slice(0, 1000) : "";
    const returnToken =
      req.nextUrl.searchParams.get("return_token") ||
      (typeof body?.returnToken === "string" ? body.returnToken : undefined);
    const guestToken =
      req.nextUrl.searchParams.get("token") ||
      (typeof body?.guestToken === "string" ? body.guestToken : undefined);

    // Fetch order with ownership check
    const order = await db.order.findUnique({
      where: { id: orderId },
      include: {
        items: { include: { product: { select: { name: true } } } },
        address: true,
        user: { select: { email: true, name: true } },
      },
    });

    if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

    const isAdmin = session?.user?.role === "ADMIN";
    const isOwner = !!(session?.user?.id && order.userId === session.user.id);
    const isReturn = verifyOrderReturnToken(order.id, returnToken);
    const isGuest = !order.userId && verifyGuestOrderToken(order.id, order.guestEmail, guestToken);

    if (!isAdmin && !isOwner && !isGuest && !isReturn) {
      if (!session?.user?.id) {
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });
      }
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    if (NON_CANCELLABLE_STATUSES.includes(order.status)) {
      return NextResponse.json({ error: `Order cannot be cancelled (status: ${order.status})` }, { status: 400 });
    }

    if (order.status === "PENDING") {
      if (order.paywayTransactionId?.startsWith("ONLINEPAY:") && configuredPaymentGateway(process.env) === "onlinepay") {
        const checkoutId = order.paywayTransactionId.slice("ONLINEPAY:".length);
        try {
          const checkout = await getOnlinePayCheckout(checkoutId);
          if (onlinePayPaymentSucceeded(checkout)) {
            return NextResponse.json(
              {
                error: "Payment was already completed for this order. Refresh to confirm your order or request a refund.",
                status: "already_paid",
              },
              { status: 409 }
            );
          }
        } catch (err) {
          console.error("[cancel] Failed to verify OnlinePay checkout status", err);
          return NextResponse.json(
            { error: "Unable to verify payment status before cancelling. Please wait a moment and try again." },
            { status: 503 }
          );
        }
      }
      const cancelled = await db.$transaction(async (tx) => {
        const changed = await tx.order.updateMany({
          where: { id: orderId, status: "PENDING" },
          data: { status: "CANCELLED", refundReason: reason || "Customer cancelled pending order" },
        });
        // Settled concurrently: do not release the coupon or raffle of a paid order.
        if (!changed.count) return false;
        if (typeof releaseCouponReservationInTransaction === "function") {
          await releaseCouponReservationInTransaction(tx, orderId);
        }
        if (tx.raffleWinner) {
          await tx.raffleWinner.updateMany({
            where: { orderId },
            data: { status: "PENDING_CLAIM", orderId: null, claimedAt: null },
          });
        }
        return true;
      });
      if (!cancelled) {
        return NextResponse.json({ error: "Order changed while cancelling. Refresh to see its current status.", status: "order_changed" }, { status: 409 });
      }
      return NextResponse.json({ success: true, cancelled: true });
    }

    // Already-paid orders: account holders (and admins) may be refunded automatically.
    // A guest holding a valid order link may only submit a refund request for admin review.
    const guestRequestOnly = !isAdmin && !isOwner && isGuest;
    if (!guestRequestOnly && (!session?.user?.id || (!isAdmin && !isOwner))) {
      return NextResponse.json({ error: "Authentication required to request a refund" }, { status: 401 });
    }


    const requestReview = () => db.$transaction(async tx => {
      const changed = await tx.order.updateMany({
        where: { id: orderId, status: order.status, refundRequested: false, refundProcessing: false },
        data: { refundRequested: true, refundReason: reason || "Customer requested refund" },
      });
      if (changed.count) await queueRefundRequest(tx, orderId, reason || "Customer requested refund");
      return changed.count;
    });

    // Guests, and orders with a booked courier consignment, are reviewed by an
    // admin so the consignment can be cancelled before money is returned.
    if (AUTO_REFUND_STATUSES.includes(order.status) && (guestRequestOnly || order.trackingNumber || !order.paywayTransactionId || order.membershipAmount > 0)) {
      await requestReview();
      await processDueEmailJobs().catch((err) => console.error("[cancel] Outbox error:", err));
      return NextResponse.json({ success: true, autoRefunded: false });
    }
    if (AUTO_REFUND_STATUSES.includes(order.status)) {
      if (order.refundAmount) return NextResponse.json({ error: "This order has a partial refund. Contact support." }, { status: 409 });
      const resuming = !!order.paywayTransactionId && order.refundProcessing && order.refundAttemptAmount === order.total && order.refundAttemptRestoreStock === true;
      const claimed = resuming ? { count: 1 } : await db.order.updateMany({ where: { id: orderId, status: order.status, refundProcessing: false, refundAmount: order.refundAmount }, data: { refundProcessing: true, refundAttemptAmount: order.total, refundAttemptRestoreStock: true } });
      if (!claimed.count) return NextResponse.json({ error: "Refund is already processing. Contact support before retrying." }, { status: 409 });
      let paywayRefundId: string | null = null;

      if (order.paywayTransactionId) {
        try {
          const refundTxn = order.paywayTransactionId.startsWith("ONLINEPAY:")
            ? await refundOnlinePayOrder({ checkoutId: order.paywayTransactionId.slice(10), orderId, orderTotal: order.total, amount: order.total, refundedBefore: 0 })
            : await refundTransaction({
            parentTransactionId: order.paywayTransactionId!,
            principalAmount: order.total,
            orderNumber: order.id,
          });
          if (refundTxn.status !== "approved" && refundTxn.status !== "approved*") {
            if (refundTxn.status === "declined" || refundTxn.status === "voided") await db.order.update({ where: { id: orderId }, data: { refundProcessing: false } });
            return NextResponse.json({ error: "Refund has not been confirmed. Contact support." }, { status: 409 });
          }
          paywayRefundId = String(refundTxn.transactionId);
        } catch (e) {
          if (e instanceof OnlinePayRefundError && e.safeToRetry) await db.order.update({ where: { id: orderId }, data: { refundProcessing: false } });
          console.error("[cancel] Payment provider refund failed", e);
          return NextResponse.json({ error: "Refund failed — please contact support" }, { status: 502 });
        }
      }

      // Restore stock atomically
      const committed = await db.$transaction(async (tx) => {
        const completed = await tx.order.updateMany({
          where: { id: orderId, refundProcessing: true, refundAmount: order.refundAmount },
          data: { refundProcessing: false },
        });
        if (!completed.count) return false;
        await refundOrderMembership(tx, orderId);
        for (const item of order.items) {
          if (item.productVariantId) {
            await tx.productVariant.update({
              where: { id: item.productVariantId },
              data: { stock: { increment: item.quantity } },
            });
          } else {
            await tx.product.update({
              where: { id: item.productId },
              data: { stock: { increment: item.quantity } },
            });
          }
        }
        await tx.order.update({
          where: { id: orderId },
          data: {
            status: "REFUNDED",
            refundRequested: true,
            refundReason: reason || "Customer requested cancellation",
            refundAmount: order.total,
            refundedAt: new Date(),
            paywayRefundId,
            refundProcessing: false,
          },
        });
        if (tx.raffleWinner) {
          await tx.raffleWinner.updateMany({
            where: { orderId },
            data: { status: "PENDING_CLAIM", orderId: null, claimedAt: null },
          });
        }
        await queueRefundReceipt(tx, orderId, Math.round(order.total * 100), order.total, true, false);
        return true;
      });
      if (!committed) return NextResponse.json({ success: true, autoRefunded: true, alreadyProcessed: true });

      await processDueEmailJobs().catch((err) => console.error("[cancel] Outbox error:", err));
      return NextResponse.json({ success: true, autoRefunded: true, refundAmount: order.total });
    }

    // ── Post-ship: mark refund requested, admin decides ──────────────────────
    if (REFUND_REQUEST_STATUSES.includes(order.status)) {
      if (order.refundRequested) {
        return NextResponse.json({ error: "Refund request already submitted" }, { status: 400 });
      }

      if (!await requestReview()) return NextResponse.json({ error: "Order changed. Refresh and try again." }, { status: 409 });

      await processDueEmailJobs().catch((err) => console.error("[cancel] Outbox error:", err));
      return NextResponse.json({ success: true, autoRefunded: false });
    }

    return NextResponse.json({ error: "Order status not eligible" }, { status: 400 });
  } catch (e) {
    console.error("[POST /api/orders/[id]/cancel]", e);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
