import { getOnlinePayCheckout, onlinePayPaymentSucceeded } from "@/lib/onlinepay";

/**
 * A PENDING order may only be abandoned (cancelled by a timeout) when we are
 * sure the customer has not paid. Orders without a provider reference never
 * reached the hosted page. OnlinePay orders are verified server-to-server; any
 * lookup failure, and any non-OnlinePay provider transaction, is treated as
 * "unsafe" so the payment reconciliation flow resolves it instead.
 */
export async function canSafelyAbandonPendingOrder(order: {
  paywayTransactionId: string | null;
}): Promise<boolean> {
  const ref = order.paywayTransactionId;
  if (!ref) return true;
  if (!ref.startsWith("ONLINEPAY:")) return false;
  try {
    const checkout = await getOnlinePayCheckout(ref.slice("ONLINEPAY:".length));
    return !onlinePayPaymentSucceeded(checkout);
  } catch {
    return false;
  }
}
