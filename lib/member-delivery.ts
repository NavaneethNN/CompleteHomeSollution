export interface MemberDeliveryProductConfig {
  memberFreeDelivery?: boolean | null;
  memberDeliveryCharge?: number | null;
  nonMemberDeliveryCharge?: number | null;
}

export type MemberDeliveryMode =
  | { type: "STANDARD" }
  | { type: "FREE"; fixedUnitCents: 0 }
  | { type: "FIXED"; fixedUnitCents: number };

export interface MemberDeliveryPartition<T extends { quantity: number }> {
  freeCount: number;
  fixedLineCount: number;
  fixedDeliveryCents: number;
  standardItems: T[];
  hasMemberDeliveryOverride: boolean;
  allOverridden: boolean;
}

export const MEMBER_FREE_DELIVERY_CODE = "MEMBER_FREE_DELIVERY";
export const MEMBER_FIXED_DELIVERY_CODE = "MEMBER_FIXED_DELIVERY";
export const NON_MEMBER_FIXED_DELIVERY_CODE = "NON_MEMBER_FIXED_DELIVERY";

export function isMemberDeliveryServiceCode(code: string | null | undefined): boolean {
  return (
    code === MEMBER_FREE_DELIVERY_CODE ||
    code === MEMBER_FIXED_DELIVERY_CODE ||
    code === NON_MEMBER_FIXED_DELIVERY_CODE
  );
}

/**
 * Resolves a product's per-audience delivery override. Members may get free
 * delivery or a fixed charge; non-members may get a fixed charge. Anything
 * not configured falls back to standard courier/manual delivery calculation.
 */
export function resolveProductMemberDeliveryMode(
  product: MemberDeliveryProductConfig | null | undefined,
  effectiveMember: boolean
): MemberDeliveryMode {
  if (!product) {
    return { type: "STANDARD" };
  }
  if (!effectiveMember) {
    if (
      typeof product.nonMemberDeliveryCharge === "number" &&
      Number.isFinite(product.nonMemberDeliveryCharge) &&
      product.nonMemberDeliveryCharge >= 0
    ) {
      return {
        type: "FIXED",
        fixedUnitCents: Math.round(product.nonMemberDeliveryCharge * 100),
      };
    }
    return { type: "STANDARD" };
  }
  if (product.memberFreeDelivery === true) {
    return { type: "FREE", fixedUnitCents: 0 };
  }
  if (
    typeof product.memberDeliveryCharge === "number" &&
    Number.isFinite(product.memberDeliveryCharge) &&
    product.memberDeliveryCharge >= 0
  ) {
    return {
      type: "FIXED",
      fixedUnitCents: Math.round(product.memberDeliveryCharge * 100),
    };
  }
  return { type: "STANDARD" };
}

/**
 * Partitions cart line items into delivery-overridden items (member or non-member rules) (free or fixed price * qty)
 * and remaining standard items whose delivery still needs courier / manual calculation.
 */
export function partitionCartForMemberDelivery<T extends { quantity: number }>(
  items: T[],
  getProductConfig: (item: T) => MemberDeliveryProductConfig | null | undefined,
  effectiveMember: boolean
): MemberDeliveryPartition<T> {
  let freeCount = 0;
  let fixedLineCount = 0;
  let fixedDeliveryCents = 0;
  const standardItems: T[] = [];

  for (const item of items) {
    const mode = resolveProductMemberDeliveryMode(getProductConfig(item), effectiveMember);
    if (mode.type === "FREE") {
      freeCount += 1;
    } else if (mode.type === "FIXED") {
      fixedLineCount += 1;
      fixedDeliveryCents += mode.fixedUnitCents * item.quantity;
    } else {
      standardItems.push(item);
    }
  }

  const hasMemberDeliveryOverride = freeCount > 0 || fixedLineCount > 0;
  return {
    freeCount,
    fixedLineCount,
    fixedDeliveryCents,
    standardItems,
    hasMemberDeliveryOverride,
    allOverridden: standardItems.length === 0 && items.length > 0,
  };
}

export function memberDeliveryShipmentKey(
  baseShipmentKey: string,
  partition: Pick<MemberDeliveryPartition<{ quantity: number }>, "hasMemberDeliveryOverride" | "fixedDeliveryCents">
): string {
  if (!partition.hasMemberDeliveryOverride) return baseShipmentKey;
  return `${baseShipmentKey}|member:${partition.fixedDeliveryCents}`;
}

export function buildMemberOverriddenShipmentKey(
  items: ReadonlyArray<{ productId: string; variantId?: string | null; quantity: number }>,
  fixedDeliveryCents: number
): string {
  const normalized = items
    .map((item) => `${item.productId}:${item.variantId ?? "base"}x${item.quantity}`)
    .sort()
    .join(",");
  return `MEMBER_OVERRIDE:${fixedDeliveryCents}:${normalized}`;
}

/**
 * Service code / labels for a cart whose every line has a delivery override.
 * Members: free perk or fixed member rate. Non-members: fixed rate (may be $0).
 */
export function resolveOverriddenDeliveryService(
  effectiveMember: boolean,
  fixedDeliveryCents: number
): { serviceCode: string; serviceName: string; carrier: string; isFree: boolean } {
  const isFree = fixedDeliveryCents === 0;
  if (effectiveMember) {
    return isFree
      ? {
          serviceCode: MEMBER_FREE_DELIVERY_CODE,
          serviceName: "Free Delivery (Member Perk)",
          carrier: "Member Free Delivery",
          isFree,
        }
      : {
          serviceCode: MEMBER_FIXED_DELIVERY_CODE,
          serviceName: "Standard Delivery (Member Rate)",
          carrier: "Member Fixed Delivery",
          isFree,
        };
  }
  return {
    serviceCode: NON_MEMBER_FIXED_DELIVERY_CODE,
    serviceName: isFree ? "Free Delivery" : "Standard Delivery (Fixed Rate)",
    carrier: isFree ? "Free Delivery" : "Fixed Rate Delivery",
    isFree,
  };
}
