/** Payment and refund transitions belong to provider-verified handlers. */
export const ADMIN_FULFILMENT_STATUSES = [
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

const FULFILMENT_ORDER = ["PAID", ...ADMIN_FULFILMENT_STATUSES] as const;

// The fulfilment team may skip stages (the manual shipping process does not
// always pass through each one) but may never move an order backwards: a
// regression would re-notify the customer with a stale status email.
function forwardOnly(from: (typeof FULFILMENT_ORDER)[number]): readonly string[] {
  return ADMIN_FULFILMENT_STATUSES.filter((status) => FULFILMENT_ORDER.indexOf(status) > FULFILMENT_ORDER.indexOf(from));
}

export const ORDER_TRANSITIONS: Record<string, readonly string[]> = {
  PENDING: [],
  PAID: forwardOnly("PAID"),
  CONFIRMED: forwardOnly("CONFIRMED"),
  PROCESSING: forwardOnly("PROCESSING"),
  SHIPPED: forwardOnly("SHIPPED"),
  OUT_FOR_DELIVERY: forwardOnly("OUT_FOR_DELIVERY"),
  DELIVERED: [], CANCELLED: [], REFUNDED: [],
};
