import { after, NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createGuestOrderToken, createOrderReturnToken } from "@/lib/order-access";
import { db } from "@/lib/db";
import { auth } from "@/auth";
import { chargeToken, PayWayApiError } from "@/lib/payway";
import { activateMembershipInTransaction } from "@/lib/membership";
import { queueOrderConfirmation, queueRefundAction, processDueEmailJobs } from "@/lib/email-outbox";
import { sendOrderConfirmationSms, sendOrderWhatsApp } from "@/lib/twilio";
import { checkCouriersPleaseAvailability, getCouriersPleaseRates } from "@/lib/couriersplease";
import { createOnlinePayCheckout, getOnlinePayCheckout, OnlinePayCheckoutError, validateOnlinePayConfiguration } from "@/lib/onlinepay";
import { shippingDestinationKey, verifyShippingQuoteToken } from "@/lib/shipping-quote";
import { calculateCartPricing, moneyToCents, splitLineForGateway } from "@/lib/cart-pricing";
import { releaseCouponReservation, releaseCouponReservationInTransaction, cleanupStalePendingCouponReservations } from "@/lib/coupon-reservation";
import { buildPackagedParcelGroups, FreightRequiredError, shipmentKey, type PackedBoxSpec, type PackagingSummary } from "@/lib/shipping-packages";
import { consumeRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";
import { assertInventoryAvailableForPendingOrder, InventoryUnavailableError } from "@/lib/inventory-reservation";
import { resolveMemberPrice } from "@/lib/member-price";
import { countCouponUsesForCustomer } from "@/lib/coupon-reservation";
import { canSafelyAbandonPendingOrder } from "@/lib/pending-order";
import { autoRefundCancelledOrder } from "@/lib/auto-refund";
import { checkoutTotals } from "@/lib/checkout-totals";
import { configuredPaymentGateway } from "@/lib/payment-gateway-selection";
import { isLargeProduct, getManualDeliveryPostcodeRate } from "@/lib/manual-delivery";
import {
  expandCourierProductVariantsForLargeCheck,
  resolveCourierPackageSet,
} from "@/lib/variant-dimensions";
import {
  buildMemberOverriddenShipmentKey,
  memberDeliveryShipmentKey,
  partitionCartForMemberDelivery,
  resolveOverriddenDeliveryService,
} from "@/lib/member-delivery";

const addressSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(1).max(40),
  line1: z.string().trim().min(3).max(120),
  line2: z.string().trim().max(120).optional(),
  suburb: z.string().trim().min(2).max(120),
  state: z.enum(["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"]),
  postcode: z.string().regex(/^\d{4}$/),
  country: z.literal("AU").default("AU"),
});

const checkoutSchema = z
  .object({
    /** Single-use token from PayWay Trusted Frame */
    // OnlinePay uses a hosted page and does not produce a PayWay token. Treat
    // an empty client value as absent rather than rejecting it before gateway
    // selection occurs.
    singleUseTokenId: z.preprocess(
      (value) => value === "" ? undefined : value,
      z.string().uuid("Invalid payment token").optional()
    ),
    items: z
      .array(
        z.object({
          productId: z.string().cuid(),
          variantId: z.string().cuid().optional(),
          quantity: z.number().int().positive().max(100),
        })
      )
      .min(1, "Cart cannot be empty")
      .max(50, "Too many items in cart"),
    address: addressSchema.optional(),
    savedAddressId: z.string().cuid().optional(),
    guestEmail: z.string().trim().email().max(254).optional(),
    shippingRateCode: z.string().max(50).optional(),
    shippingCost: z.number().min(0).max(5000).optional(),
    shippingQuoteToken: z.string().max(1024).optional(),
    couponCode: z.string().max(20).optional(),
    addMembership: z.boolean().optional(),
    raffleWinnerId: z.string().cuid().optional(),
    fulfillmentType: z.enum(["DELIVERY", "STORE_PICKUP", "MANUAL_DELIVERY"]).default("DELIVERY"),
    /** REL-5: Client-generated UUID for idempotency. Same key on retries returns
     *  the existing order instead of creating a duplicate. A new key must be
     *  generated for each distinct Place Order attempt. */
    idempotencyKey: z.string().uuid(),
  })
  .superRefine((data, ctx) => {
    if (!data.savedAddressId && !data.address) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Address is required",
        path: ["address"],
      });
    }
  });

export async function POST(req: NextRequest) {
  try {
    const gateway = configuredPaymentGateway(process.env);
    if (!gateway) return NextResponse.json({ error: "Payment checkout is temporarily unavailable." }, { status: 503 });
    const session = await auth();
    const limit = await consumeRateLimit("checkout", `${getClientIp(req.headers)}:${session?.user?.id ?? "guest"}`, 12, 10 * 60);
    if (!limit.allowed) return rateLimitResponse(limit);
    if (Number(req.headers.get("content-length") ?? 0) > 32_768) return NextResponse.json({ error: "Request too large" }, { status: 413 });
    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
    const input = checkoutSchema.parse(body);
    const useOnlinePay = gateway === "onlinepay";

    if (useOnlinePay) {
      validateOnlinePayConfiguration();
      const returnUrl = process.env.ONLINEPAY_RETURN_BASE_URL || process.env.NEXT_PUBLIC_APP_URL;
      if (!returnUrl || !URL.canParse(returnUrl) || new URL(returnUrl).protocol !== "https:") {
        return NextResponse.json({ error: "OnlinePay requires HTTPS. Configure ONLINEPAY_RETURN_BASE_URL with your HTTPS app URL (https://localhost:3000 for local testing)." }, { status: 503 });
      }
      const returnOrigin = new URL(returnUrl);
      if (["localhost", "127.0.0.1", "[::1]"].includes(returnOrigin.hostname) && req.nextUrl.origin !== returnOrigin.origin) {
        return NextResponse.json({ error: "The payment return URL points to HTTPS localhost, but this site is running at a different address. Start npm run dev and open https://localhost:3000." }, { status: 503 });
      }
    }

    // A cart must have one line per product/variant. Besides producing clearer
    // order data, this prevents a duplicate client line from bypassing the
    // per-line stock check before payment is taken.
    const itemKeys = input.items.map((item) => `${item.productId}:${item.variantId ?? "base"}`);
    if (new Set(itemKeys).size !== itemKeys.length) {
      return NextResponse.json({ error: "Your cart contains duplicate items. Please refresh and try again." }, { status: 400 });
    }

    // ── REL-5: Idempotency check ──────────────────────────────────────────────
    // If the client sent an idempotencyKey and an order with that key already
    // exists, return the existing order's data immediately without creating a
    // duplicate. This handles browser retries, double-clicks, and network
    // hiccups where the first request succeeded but the response was lost.
    if (!session?.user?.id && !input.guestEmail) {
      return NextResponse.json({ error: "An email address is required." }, { status: 400 });
    }
    const replay = async () => {
      const existing = await db.order.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (!existing) return null;
      const ownerMatches = session?.user?.id
        ? existing.userId === session.user.id
        : !existing.userId && existing.guestEmail === input.guestEmail?.trim().toLowerCase();
      if (!ownerMatches) return NextResponse.json({ error: "Checkout key is already in use." }, { status: 409 });
      if (existing.status === "CANCELLED" || existing.status === "REFUNDED") {
        return NextResponse.json({ error: "This checkout is closed. Start a new checkout.", retryWithNewKey: true }, { status: 409 });
      }
      if (existing.status === "PENDING" && existing.paywayTransactionId?.startsWith("ONLINEPAY:")) {
        try {
          const checkout = await getOnlinePayCheckout(existing.paywayTransactionId.slice(10));
          if (typeof checkout.url === "string") {
            return NextResponse.json({
              orderId: existing.id,
              guestToken: !existing.userId && existing.guestEmail ? createGuestOrderToken(existing.id, existing.guestEmail) : undefined,
              status: "redirect",
              checkoutUrl: checkout.url,
            });
          }
        } catch (err) {
          console.warn("[checkout/session] OnlinePay replay lookup failed, returning pending", err);
        }
      }
      return NextResponse.json({
        orderId: existing.id,
        guestToken: !existing.userId && existing.guestEmail ? createGuestOrderToken(existing.id, existing.guestEmail) : undefined,
        status: existing.status === "PENDING" ? "pending" : "success",
        idempotent: true,
      });
    };
    const previousResponse = await replay();
    if (previousResponse) return previousResponse;

    // ── Resolve address ──────────────────────────────────────────────────────
    let deliveryAddress: z.infer<typeof addressSchema>;
    if (input.savedAddressId) {
      if (!session?.user?.id) return NextResponse.json({ error: "Authentication required to use saved addresses" }, { status: 401 });
      const existing = await db.address.findFirst({ where: { id: input.savedAddressId, userId: session.user.id } });
      if (!existing) return NextResponse.json({ error: "Address not found" }, { status: 400 });
      const parsedAddress = addressSchema.safeParse({ name: existing.name, phone: existing.phone, line1: existing.line1, line2: existing.line2 ?? undefined, suburb: existing.suburb, state: existing.state, postcode: existing.postcode, country: "AU" });
      if (!parsedAddress.success) return NextResponse.json({ error: "Saved address needs updating before checkout." }, { status: 400 });
      deliveryAddress = parsedAddress.data;
    } else {
      deliveryAddress = input.address!;
    }

    // ── Raffle Winner Verification ───────────────────────────────────────────
    let raffleWinner: Prisma.RaffleWinnerGetPayload<{ include: { prize: true; raffle: true } }> | null = null;
    if (input.raffleWinnerId) {
      if (!session?.user?.id) {
        return NextResponse.json({ error: "You must be logged in to claim a raffle prize." }, { status: 401 });
      }
      raffleWinner = await db.raffleWinner.findUnique({
        where: { id: input.raffleWinnerId },
        include: { prize: true, raffle: true },
      });
      if (!raffleWinner) {
        return NextResponse.json({ error: "Raffle winning record not found." }, { status: 404 });
      }
      if (raffleWinner.userId !== session.user.id) {
        return NextResponse.json({ error: "Unauthorized: This raffle prize does not belong to your account." }, { status: 403 });
      }
      if (raffleWinner.status !== "PENDING_CLAIM") {
        // Auto-recover if previously claimed by a CANCELLED order or an abandoned PENDING order older than 15 minutes
        if (raffleWinner.status === "CLAIMED" && raffleWinner.orderId) {
          const prevOrder = await db.order.findUnique({
            where: { id: raffleWinner.orderId },
            select: { id: true, status: true, createdAt: true, paywayTransactionId: true },
          });
          const isCancelled = prevOrder && prevOrder.status === "CANCELLED";
          // Only abandon a pending order when the provider confirms it was not paid.
          const isAbandonedPending =
            prevOrder &&
            prevOrder.status === "PENDING" &&
            Date.now() - prevOrder.createdAt.getTime() > 15 * 60 * 1000 &&
            (await canSafelyAbandonPendingOrder(prevOrder));

          if (isCancelled || isAbandonedPending) {
            const rwId = raffleWinner.id;
            await db.$transaction(async (tx) => {
              if (isAbandonedPending) {
                const cancelled = await tx.order.updateMany({
                  where: { id: prevOrder.id, status: "PENDING" },
                  data: { status: "CANCELLED" },
                });
                // The order was settled concurrently: keep the prize claimed.
                if (!cancelled.count) return;
                if (typeof tx.order?.findUnique === "function") {
                  await releaseCouponReservationInTransaction(tx, prevOrder.id);
                }
              }
              await tx.raffleWinner.update({
                where: { id: rwId },
                data: { status: "PENDING_CLAIM", orderId: null, claimedAt: null },
              });
            });
            raffleWinner.status = "PENDING_CLAIM";
          }
        }
        if (raffleWinner.status !== "PENDING_CLAIM") {
          return NextResponse.json({ error: "This raffle prize has already been claimed or is being processed." }, { status: 400 });
        }
      }

      if (!raffleWinner.prize?.productId) {
        return NextResponse.json(
          { error: "Raffle prize item must be prepared through your Account Raffles dashboard before checkout." },
          { status: 400 }
        );
      }
    }

    // ── Fetch products, customer state, membership plan, and coupon in parallel ──
    type CouponWithRelations = Awaited<ReturnType<typeof db.coupon.findUnique>> & {
      products: { productId: string }[];
      categories: { categoryId: string }[];
    };
    const productIds = [...new Set(input.items.map((i) => i.productId))];
    const wantsMembership = input.addMembership === true && !!session?.user?.id;
    const couponCode = input.couponCode?.trim().toUpperCase();

    const [products, currentUser, defaultPlan, initialCoupon] = await Promise.all([
      db.product.findMany({
        where: { id: { in: productIds }, isActive: true },
        include: {
          productVariants: {
            where: { isActive: true },
            include: {
              values: {
                include: {
                  variantValue: {
                    include: {
                      variantAttribute: { select: { name: true } },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      session?.user?.id
        ? db.user.findUnique({ where: { id: session.user.id }, select: { isMember: true, membershipExpiry: true } })
        : Promise.resolve(null),
      wantsMembership
        ? db.membershipPlan.findFirst({
            where: { isActive: true, isDefault: true },
            select: { id: true, price: true, durationDays: true },
          })
        : Promise.resolve(null),
      couponCode
        ? (db.coupon.findUnique({
            where: { code: couponCode },
            include: {
              products: { select: { productId: true } },
              categories: { select: { categoryId: true } },
            },
          }) as Promise<CouponWithRelations | null>)
        : Promise.resolve(null),
    ]);

    if (products.length !== productIds.length) {
      return NextResponse.json({ error: "One or more products are unavailable." }, { status: 400 });
    }

    // Expired memberships must not receive member prices or
    // members-only coupons merely because a stale boolean is still set.
    const isMemberFromDb = !!currentUser?.isMember &&
      (!currentUser.membershipExpiry || currentUser.membershipExpiry > new Date());
    const alreadyMember = isMemberFromDb;
    const effectiveMember = isMemberFromDb || (wantsMembership && !alreadyMember);
    if (wantsMembership && !alreadyMember && !defaultPlan) {
      return NextResponse.json({ error: "Membership is currently unavailable." }, { status: 400 });
    }

    // ── Coupon validation ─────────────────────────────────────────────────────
    const coupon: CouponWithRelations | null = initialCoupon;
    let couponDiscount = 0;

    if (couponCode) {
      if (!coupon || !coupon.isActive) {
        return NextResponse.json({ error: "Invalid or inactive coupon" }, { status: 400 });
      }
      const now = new Date();
      if (coupon.startDate && now < new Date(coupon.startDate)) {
        return NextResponse.json({ error: "Coupon not yet valid" }, { status: 400 });
      }
      if (coupon.endDate && now > new Date(coupon.endDate)) {
        return NextResponse.json({ error: "Coupon expired" }, { status: 400 });
      }
      if (coupon.usageLimit || coupon.perUserLimit) {
        // Clean up any abandoned PENDING orders (> 30 mins) holding this coupon
        await cleanupStalePendingCouponReservations(coupon.id, session?.user?.id);
        const refreshed = await db.coupon.findUnique({
          where: { id: coupon.id },
          select: { usageCount: true },
        });
        if (refreshed) coupon.usageCount = refreshed.usageCount;
      }
      if (coupon.usageLimit && coupon.usageCount >= coupon.usageLimit) {
        return NextResponse.json({ error: "Coupon usage limit reached" }, { status: 400 });
      }
      if (coupon.perUserLimit) {
        const userUsageCount = await countCouponUsesForCustomer(db, coupon.id, session?.user?.id, input.guestEmail);
        if (userUsageCount >= coupon.perUserLimit) {
          return NextResponse.json({ error: "Coupon usage limit reached for your account" }, { status: 400 });
        }
      }

      if (coupon.memberEligibility === "MEMBERS_ONLY" && !isMemberFromDb) {
        return NextResponse.json({ error: "This coupon is only available for members" }, { status: 400 });
      }
      if (coupon.memberEligibility === "NON_MEMBERS" && effectiveMember) {
        return NextResponse.json({ error: "This coupon is only available for non-members" }, { status: 400 });
      }

    }

    // ── Pricing ───────────────────────────────────────────────────────────────
    // Recalculate coupon discounts from the authoritative (including member)
    // prices. Crucially, PRODUCT and CATEGORY coupons only discount eligible
    // lines; they must not be spread across unrelated cart items.
    const applicableProductIds = new Set<string>(
      coupon?.type === "PRODUCT"
        ? coupon.products.map((p) => p.productId)
        : coupon?.type === "CATEGORY"
          ? products.filter((p) => coupon.categories.some((c) => c.categoryId === p.categoryId)).map((p) => p.id)
          : products.map((p) => p.id)
    );
    const requestedQtyBySku = new Map<string, number>();
    for (const item of input.items) {
      const skuKey = `${item.productId}:${item.variantId ?? "base"}`;
      requestedQtyBySku.set(skuKey, (requestedQtyBySku.get(skuKey) ?? 0) + item.quantity);
    }
    for (const item of input.items) {
      const product = products.find((p) => p.id === item.productId)!;
      const stock = item.variantId
        ? product.productVariants.find((variant) => variant.id === item.variantId)?.stock
        : product.stock;
      if (stock == null) return NextResponse.json({ error: "Variant not found" }, { status: 400 });
      const totalRequestedQty = requestedQtyBySku.get(`${item.productId}:${item.variantId ?? "base"}`) ?? item.quantity;
      if (stock < totalRequestedQty) {
        return NextResponse.json({ error: `Insufficient stock for ${product.name}` }, { status: 400 });
      }
    }

    let rafflePrizeApplied = false;
    const priceLines: Array<{ key: string; unitPriceCents: number; quantity: number; eligible: boolean }> = [];

    for (const item of input.items) {
      const product = products.find((p) => p.id === item.productId)!;
      const variant = item.variantId ? product.productVariants.find((v) => v.id === item.variantId) : null;
      const regularPrice = variant?.price ?? product.basePrice;
      const memberPrice = resolveMemberPrice(regularPrice, variant?.memberPrice, product.memberPrice);
      const standardPrice = effectiveMember && memberPrice !== null ? memberPrice : regularPrice;

      const isRafflePrizeItem =
        raffleWinner &&
        !rafflePrizeApplied &&
        raffleWinner.prize?.productId === item.productId &&
        (!raffleWinner.prize?.productVariantId || raffleWinner.prize.productVariantId === item.variantId);

      if (isRafflePrizeItem && raffleWinner) {
        rafflePrizeApplied = true;
        const winningPrice =
          raffleWinner.prizeType === "FREE_PRODUCT"
            ? 0
            : (raffleWinner.winningPrice || raffleWinner.prize.price || 0);

        // Exactly 1 unit is discounted to winning price; cannot be discounted further by coupons
        priceLines.push({
          key: `${item.productId}:${item.variantId ?? "base"}:raffle`,
          unitPriceCents: moneyToCents(winningPrice),
          quantity: 1,
          eligible: false,
        });

        // Any excess units over 1 are charged at regular/member price
        if (item.quantity > 1) {
          priceLines.push({
            key: `${item.productId}:${item.variantId ?? "base"}`,
            unitPriceCents: moneyToCents(standardPrice),
            quantity: item.quantity - 1,
            eligible: applicableProductIds.has(item.productId),
          });
        }
      } else {
        priceLines.push({
          key: `${item.productId}:${item.variantId ?? "base"}`,
          unitPriceCents: moneyToCents(standardPrice),
          quantity: item.quantity,
          eligible: applicableProductIds.has(item.productId),
        });
      }
    }

    if (input.raffleWinnerId && !rafflePrizeApplied) {
      return NextResponse.json(
        { error: "Your cart does not contain the eligible raffle prize product." },
        { status: 400 }
      );
    }

    const undiscounted = calculateCartPricing(priceLines);
    const applicableSubtotal = undiscounted.applicableSubtotalCents / 100;
    if (coupon) {
      if (applicableSubtotal <= 0) {
        return NextResponse.json({ error: "This coupon is not valid for the items in your cart" }, { status: 400 });
      }
      if (coupon.minOrderAmount && applicableSubtotal < coupon.minOrderAmount) {
        return NextResponse.json({ error: `Minimum order amount of $${coupon.minOrderAmount.toFixed(2)} required` }, { status: 400 });
      }
    }
    const pricing = calculateCartPricing(priceLines, coupon ? {
      type: coupon.discountType,
      value: coupon.discountValue,
      maxDiscount: coupon.maxDiscount,
    } : null);
    couponDiscount = pricing.discountCents / 100;
    const subtotal = pricing.subtotalCents / 100;

    const membershipCharge = wantsMembership && !alreadyMember ? defaultPlan!.price : 0;
    const netSubtotal = Math.round(pricing.subtotalCents) / 100;
    const partition = partitionCartForMemberDelivery(
      input.items,
      (item) => products.find((p) => p.id === item.productId),
      effectiveMember
    );
    const hasFixedDeliveryOverride = partition.fixedDeliveryCents > 0;
    const freeShipping = netSubtotal >= 1200 && !hasFixedDeliveryOverride;
    let fulfillmentType = input.fulfillmentType || "DELIVERY";
    if (fulfillmentType === "DELIVERY" && input.shippingRateCode === "MANUAL_DELIVERY") {
      fulfillmentType = "MANUAL_DELIVERY";
    }

    let shippingCost: number;
    let shippingServiceCode: string | null = null;
    let resolvedCarrier: string = "Couriers Please";
    let orderPackaging: PackagingSummary | null = null;
    let orderPackedBoxes: PackedBoxSpec[] | null = null;

    if (fulfillmentType === "STORE_PICKUP") {
      shippingCost = 0;
      shippingServiceCode = "STORE_PICKUP";
      resolvedCarrier = "Store Pickup";
    } else if (fulfillmentType === "MANUAL_DELIVERY") {
      const manualRate = await getManualDeliveryPostcodeRate(deliveryAddress.postcode);
      if (!manualRate || !manualRate.available) {
        return NextResponse.json(
          { error: `Manual delivery is not available for postcode ${deliveryAddress.postcode}. Please choose Store Pickup.` },
          { status: 400 }
        );
      }
      shippingCost = Math.round(manualRate.charge * 100 + partition.fixedDeliveryCents) / 100;
      shippingServiceCode = "MANUAL_DELIVERY";
      resolvedCarrier = "Complete Home Sollution (Manual Delivery)";
    } else if (partition.allOverridden) {
      const expectedCents = partition.fixedDeliveryCents;
      const clientCost = Math.round((input.shippingCost ?? 0) * 100) / 100;
      const clientCents = Math.round(clientCost * 100);
      if (clientCents !== expectedCents) {
        return NextResponse.json(
          {
            error: `Shipping cost mismatch. Expected $${(expectedCents / 100).toFixed(2)}, received $${clientCost.toFixed(2)}. Please refresh and try again.`,
          },
          { status: 400 }
        );
      }
      const overriddenService = resolveOverriddenDeliveryService(effectiveMember, expectedCents);
      const defaultServiceCode = overriddenService.serviceCode;
      if (input.shippingQuoteToken) {
        const expectedPrice = expectedCents / 100;
        const validToken = verifyShippingQuoteToken({
          token: input.shippingQuoteToken,
          postcode: deliveryAddress.postcode,
          destinationKey: shippingDestinationKey(deliveryAddress),
          shipmentKey: buildMemberOverriddenShipmentKey(input.items, partition.fixedDeliveryCents),
          serviceCode: input.shippingRateCode ?? defaultServiceCode,
          price: expectedPrice,
        });
        if (!validToken) {
          return NextResponse.json(
            { error: "Shipping quote expired or invalid. Please refresh shipping options and try again." },
            { status: 400 }
          );
        }
      }
      shippingCost = expectedCents / 100;
      shippingServiceCode = input.shippingRateCode || defaultServiceCode;
      resolvedCarrier = overriddenService.carrier;
    } else {
      // Standard Courier Delivery (evaluated strictly on non-member-overridden items)
      const hasLargeItems = partition.standardItems.some((item) => {
        const product = products.find((p) => p.id === item.productId);
        if (!product) return false;
        const variant = item.variantId
          ? product.productVariants.find((v) => v.id === item.variantId)
          : null;
        return expandCourierProductVariantsForLargeCheck(product, variant).some((entry) =>
          isLargeProduct(entry)
        );
      });
      if (hasLargeItems) {
        return NextResponse.json(
          { error: "Cart contains large items (e.g. sofas) that cannot be delivered via standard courier. Please select Store Pickup or Manual Delivery." },
          { status: 400 }
        );
      }

      let parcelGroups;
      try {
        const packagedResult = await buildPackagedParcelGroups(partition.standardItems.map(item => {
          const product = products.find(value => value.id === item.productId)!;
          const variant = item.variantId ? product.productVariants.find(value => value.id === item.variantId) : null;
          const pkg = resolveCourierPackageSet(product, variant);
          return {
            key: `${item.productId}:${item.variantId ?? "base"}`,
            quantity: item.quantity,
            weight: pkg.weight,
            length: pkg.length,
            width: pkg.width,
            height: pkg.height,
            requiresPackaging: pkg.requiresPackaging,
            extraPackages: pkg.extraPackages,
            label: product.name,
          };
        }));
        parcelGroups = packagedResult.groups;
        orderPackaging = packagedResult.packaging;
        orderPackedBoxes = packagedResult.boxes;
      } catch (error) {
        if (error instanceof FreightRequiredError) {
          return NextResponse.json({ error: error.message, freightRequired: true }, { status: 422 });
        }
        throw error;
      }
      const parcelShipmentKey = memberDeliveryShipmentKey(shipmentKey(parcelGroups), partition);
      if (!freeShipping && (!input.shippingCost || input.shippingCost <= 0)) {
        return NextResponse.json(
          { error: "A shipping rate is required for this order" },
          { status: 400 }
        );
      }

      // ── SEC-4: Server-side shipping cost verification ─────────────────────────
      // A signed Couriers Please quote is bound to the full destination and parcel set.
      // Without a valid token, fetch a fresh quote and require exact cents.
      if (freeShipping) {
        if (checkCouriersPleaseAvailability().available) {
          try {
            const rates = await getCouriersPleaseRates(deliveryAddress, parcelGroups);
            shippingServiceCode = rates.length > 0 ? rates[0].serviceCode : null;
          } catch (error) {
            console.warn("[checkout] Couriers Please rate check exception for free shipping:", error);
            shippingServiceCode = null;
          }
        } else {
          shippingServiceCode = null;
        }
        shippingCost = 0;
      } else {
        const toPostcode = deliveryAddress.postcode;

        let serverShippingCost: number | null = null;

        const clientCost = Math.round((input.shippingCost ?? 0) * 100) / 100;
        if (verifyShippingQuoteToken({
          token: input.shippingQuoteToken,
          postcode: toPostcode,
          destinationKey: shippingDestinationKey(deliveryAddress),
          shipmentKey: parcelShipmentKey,
          serviceCode: input.shippingRateCode,
          price: clientCost,
        })) {
          serverShippingCost = clientCost;
        } else if (toPostcode && /^\d{4}$/.test(toPostcode) && input.shippingRateCode) {
          try {
            if (checkCouriersPleaseAvailability().available) {
              try {
                const rates = await getCouriersPleaseRates(deliveryAddress, parcelGroups);
                const matchedRate = rates.find((r) => r.serviceCode === input.shippingRateCode);
                if (matchedRate) {
                  serverShippingCost =
                    Math.round((matchedRate.price * 100 + partition.fixedDeliveryCents)) / 100;
                }
              } catch (cpErr) {
                console.warn("[checkout] Couriers Please rate check exception:", cpErr);
              }
            }
          } catch (shippingError) {
            console.error("[checkout] Shipping rate fetch failed", shippingError);
          }
        }

        if (serverShippingCost !== null) {
          const serverCost = Math.round(serverShippingCost * 100) / 100;
          if (Math.round(clientCost * 100) !== Math.round(serverCost * 100)) {
            return NextResponse.json(
              {
                error: `Shipping cost mismatch. Expected $${serverCost.toFixed(2)}, received $${clientCost.toFixed(2)}. Please refresh and try again.`,
              },
              { status: 400 }
            );
          }
          shippingCost = serverCost;
          shippingServiceCode = input.shippingRateCode ?? null;
        } else {
          // Do not charge an unverified client-supplied shipping amount.
          return NextResponse.json({ error: "Shipping could not be verified. Refresh shipping options and try again." }, { status: 503 });
        }
      }
    }
    const { tax, total } = checkoutTotals(subtotal, shippingCost, membershipCharge);
    if (total > 0 && !useOnlinePay && !input.singleUseTokenId) {
      return NextResponse.json({ error: "Payment details are required." }, { status: 400 });
    }

    // ── Create order in DB (PENDING until payment confirmed) ─────────────────
    let order;
    try {
      order = await db.$transaction(async (tx) => {
        if (coupon) {
          await tx.$queryRaw`SELECT id FROM "Coupon" WHERE id = ${coupon.id} FOR UPDATE`;
          const currentCoupon = await tx.coupon.findUnique({
            where: { id: coupon.id },
            select: { isActive: true, usageCount: true, usageLimit: true, perUserLimit: true },
          });
          if (!currentCoupon?.isActive ||
              (currentCoupon.usageLimit != null && currentCoupon.usageCount >= currentCoupon.usageLimit)) {
            throw new Error("COUPON_LIMIT");
          }
          if (currentCoupon.perUserLimit != null) {
            const uses = await countCouponUsesForCustomer(tx, coupon.id, session?.user?.id, input.guestEmail);
            if (uses >= currentCoupon.perUserLimit) throw new Error("COUPON_USER_LIMIT");
          }
        }
        await assertInventoryAvailableForPendingOrder(tx, input.items);
        const createdOrder = await tx.order.create({
        data: {
        ...(session?.user?.id ? { user: { connect: { id: session.user.id } } } : {}),
        guestEmail: !session?.user?.id ? (input.guestEmail?.trim().toLowerCase() || null) : null,
        guestPhone: !session?.user?.id ? (input.address?.phone ?? null) : null,
        address: { create: deliveryAddress },
        subtotal,
        shippingCost,
        shippingServiceCode,
        carrier: resolvedCarrier,
        fulfillmentType,
        pickupStatus: fulfillmentType === "STORE_PICKUP" ? "PENDING_SCHEDULE" : null,
        packagePresetId: orderPackaging?.presetId || null,
        packageName: orderPackaging?.packageName || null,
        packedWeight: orderPackaging?.packedWeight || null,
        packedLength: orderPackaging?.length || null,
        packedWidth: orderPackaging?.width || null,
        packedHeight: orderPackaging?.height || null,
        packageOverride: false,
        ...(orderPackedBoxes && orderPackedBoxes.length > 0 ? { packedBoxes: orderPackedBoxes } : {}),
        tax,
        discount: couponDiscount,
        total,
        status: "PENDING",
        membershipAmount: membershipCharge,
        membershipPlanId: membershipCharge > 0 ? defaultPlan!.id : null,
        membershipDurationDays: membershipCharge > 0 ? defaultPlan!.durationDays : null,
        // REL-5: Store the idempotency key so retries can find this order
        idempotencyKey: input.idempotencyKey,
        couponReserved: !!coupon,
        ...(coupon ? { coupon: { connect: { id: coupon.id } }, couponCode: coupon.code } : {}),
        items: {
          // A line whose net total is not divisible by its quantity is stored as up to
          // two rows with whole-cent unit prices, so item totals equal the order subtotal.
          create: pricing.lines.flatMap((line) => splitLineForGateway(line).map((part) => ({ line, part }))).map(({ line, part }) => {
            const [productId, rawVariantId] = line.key.split(":");
            const variantId = rawVariantId === "base" ? null : rawVariantId;
            const isRaffleLine = line.key.endsWith(":raffle");

            const product = products.find((p) => p.id === productId)!;
            const variant = variantId
              ? product.productVariants.find((v) => v.id === variantId)
              : null;

            const typedVariant = variant as (typeof variant & {
              values?: Array<{ variantValue?: { variantAttribute?: { name?: string }; value?: string } }>;
              variantValues?: Array<{ attribute?: { name?: string }; value?: string }>;
            }) | null;

            let variantSummary: string | null = null;
            if (isRaffleLine && raffleWinner) {
              variantSummary =
                raffleWinner.prizeType === "FREE_PRODUCT"
                  ? `Raffle Winner Free Gift (${raffleWinner.raffle.title})`
                  : `Raffle Winner Exclusive Price $${raffleWinner.winningPrice || raffleWinner.prize.price || 0} (${raffleWinner.raffle.title})`;
            } else if (typedVariant && Array.isArray(typedVariant.values) && typedVariant.values.length > 0) {
              variantSummary = typedVariant.values
                .map((vv) => `${vv.variantValue?.variantAttribute?.name || "Option"}: ${vv.variantValue?.value ?? ""}`)
                .join(", ");
            } else if (typedVariant && typedVariant.variantValues && typedVariant.variantValues.length > 0) {
              variantSummary = typedVariant.variantValues
                .map((vv) => `${vv.attribute?.name || "Option"}: ${vv.value}`)
                .join(", ");
            }

            return {
              productId,
              productVariantId: variantId,
              quantity: part.quantity,
              unitPrice: part.unitPriceCents / 100,
              variantSummary,
            };
          }),
        },
        },
        include: {
          items: { include: { product: { select: { name: true } } } },
          address: true,
          user: { select: { email: true, name: true, phone: true } },
        },
      });

        if (input.raffleWinnerId && raffleWinner) {
          const claimTx = await tx.raffleWinner.updateMany({
            where: {
              id: raffleWinner.id,
              userId: session!.user!.id!,
              status: "PENDING_CLAIM",
            },
            data: {
              status: "CLAIMED",
              orderId: createdOrder.id,
              shippingAddressId: createdOrder.addressId,
              shippingAddress: deliveryAddress,
              deliveryStatus: "PROCESSING",
              claimedAt: new Date(),
            },
          });

          if (claimTx.count === 0) {
            throw new Error("RAFFLE_ALREADY_CLAIMED");
          }

          await tx.raffleAuditLog.create({
            data: {
              raffleId: raffleWinner.raffleId,
              adminId: session!.user!.id!,
              action: "PRIZE_CLAIMED_VIA_CHECKOUT",
              details: {
                winnerId: raffleWinner.id,
                orderId: createdOrder.id,
                prizeType: raffleWinner.prizeType,
                winningPrice: raffleWinner.winningPrice,
                shippingCost,
                total,
              },
            },
          });
        }
        if (coupon) {
          await tx.coupon.update({ where: { id: coupon.id }, data: { usageCount: { increment: 1 } } });
          if (session?.user?.id) {
            await tx.userCoupon.create({
              data: { userId: session.user.id, couponId: coupon.id, orderId: createdOrder.id },
            });
          }
        }
        return createdOrder;
      });
    } catch (error) {
      // Two requests can both pass the initial lookup and race to insert the
      // same key. The unique constraint is the final idempotency guard.
      if (
        input.idempotencyKey &&
        typeof error === "object" && error !== null &&
        "code" in error && error.code === "P2002"
      ) {
        const response = await replay();
        if (response) return response;
      }
      if (error instanceof Error && error.message === "RAFFLE_ALREADY_CLAIMED") {
        return NextResponse.json({ error: "This raffle prize has already been claimed or is being processed." }, { status: 409 });
      }
      if (error instanceof Error && ["COUPON_LIMIT", "COUPON_USER_LIMIT"].includes(error.message)) {
        return NextResponse.json({ error: "Coupon usage limit reached" }, { status: 409 });
      }
      if (error instanceof InventoryUnavailableError) {
        const name = products.find(product => product.id === error.productId)?.name ?? "An item";
        return NextResponse.json({ error: `${name} is currently held by another checkout. Please try again shortly.` }, { status: 409 });
      }
      throw error;
    }

    // ── Free Order Handling (e.g. 100% Free Raffle Gift or zero-cost order) ──
    if (order.total === 0) {
      let settled = false;
      try {
        settled = await db.$transaction(async (tx) => {
          const claimed = await tx.order.updateMany({
            where: { id: order.id, status: "PENDING" },
            data: {
              status: "PAID",
              paywayTransactionId: "FREE_ORDER",
              couponReserved: false,
            },
          });
          if (!claimed.count) return false;

          for (const item of order.items) {
            if (item.productVariantId) {
              const updated = await tx.productVariant.updateMany({
                where: {
                  id: item.productVariantId,
                  stock: { gte: item.quantity },
                },
                data: { stock: { decrement: item.quantity } },
              });
              if (updated.count === 0) {
                const variant = await tx.productVariant.findUnique({
                  where: { id: item.productVariantId },
                  select: { product: { select: { name: true } } },
                });
                throw new Error(`OUT_OF_STOCK:${variant?.product.name ?? "A product"}`);
              }
            } else {
              const updated = await tx.product.updateMany({
                where: {
                  id: item.productId,
                  stock: { gte: item.quantity },
                },
                data: { stock: { decrement: item.quantity } },
              });
              if (updated.count === 0) {
                const product = await tx.product.findUnique({
                  where: { id: item.productId },
                  select: { name: true },
                });
                throw new Error(`OUT_OF_STOCK:${product?.name ?? "A product"}`);
              }
            }
          }
          await queueOrderConfirmation(tx, order.id);
          if (order.membershipAmount > 0 && order.userId) {
            await activateMembershipInTransaction(tx, {
              userId: order.userId,
              planId: order.membershipPlanId,
              durationDays: order.membershipDurationDays ?? undefined,
              amountPaid: order.membershipAmount,
              paywaySessionId: `order:${order.id}:membership`,
            });
          }
          return true;
        });
      } catch (txErr) {
        const message = txErr instanceof Error ? txErr.message : "";
        if (message.startsWith("OUT_OF_STOCK:")) {
          const productName = message.replace("OUT_OF_STOCK:", "");
          await db.$transaction(async (tx) => {
            const changed = await tx.order.updateMany({
              where: { id: order.id, status: "PENDING" },
              data: { status: "CANCELLED", refundReason: "Stock unavailable during free order confirmation" },
            });
            if (changed.count) {
              if (typeof tx.order?.findUnique === "function") {
                await releaseCouponReservationInTransaction(tx, order.id);
              }
              if (tx.raffleWinner) {
                await tx.raffleWinner.updateMany({
                  where: { orderId: order.id },
                  data: { status: "PENDING_CLAIM", orderId: null, claimedAt: null },
                });
              }
            }
          });
          return NextResponse.json(
            {
              error: `Sorry, "${productName}" just sold out.`,
              status: "out_of_stock",
            },
            { status: 409 }
          );
        }
        throw txErr;
      }

      if (!settled) {
        return NextResponse.json({ error: "Order was already processed or cancelled." }, { status: 409 });
      }

      if (order.membershipAmount > 0) {
        try { revalidatePath("/admin/membership"); } catch {}
      }

      after(async () => {
        const phone = order.user?.phone ?? order.guestPhone ?? order.address?.phone;
        if (phone) {
          await sendOrderConfirmationSms(phone, order.id, 0).catch(() => {});
          await sendOrderWhatsApp(phone, order.id, 0).catch(() => {});
        }
        await processDueEmailJobs().catch((err) => {
          console.error("[checkout/session] Immediate email job processing failed", err);
        });
      });

      if (input.raffleWinnerId) {
        try {
          revalidatePath("/account/raffles");
          if (raffleWinner?.raffle?.slug) {
            revalidatePath(`/raffles/${raffleWinner.raffle.slug}`);
          }
        } catch {}
      }

      return NextResponse.json({
        orderId: order.id,
        guestToken: !order.userId && order.guestEmail ? createGuestOrderToken(order.id, order.guestEmail) : undefined,
        status: "success",
      });
    }

    // OnlinePay HPP keeps card data entirely on Westpac's hosted page. Orders
    // remain PENDING until a webhook or the signed return page verifies the
    // transaction server-to-server; the redirect itself is never payment proof.
    if (useOnlinePay) {
      let hostedCheckout: Awaited<ReturnType<typeof createOnlinePayCheckout>> | null = null;
      try {
        const appUrl = process.env.ONLINEPAY_RETURN_BASE_URL || process.env.NEXT_PUBLIC_APP_URL;
        if (!appUrl) {
          throw new Error("NEXT_PUBLIC_APP_URL must be configured for OnlinePay checkout.");
        }
        if (new URL(appUrl).protocol !== "https:") {
          throw new Error("OnlinePay requires an HTTPS return URL. Configure ONLINEPAY_RETURN_BASE_URL with your HTTPS application URL.");
        }
        const email = order.user?.email ?? order.guestEmail;
        if (!email) throw new Error("An email address is required for OnlinePay checkout.");
        const [firstName = "Customer", ...rest] = (order.address.name || "Customer").trim().split(/\s+/);
        const signedReturnUrl = `${appUrl.replace(/\/$/, "")}/order-confirmation/${order.id}?return_token=${createOrderReturnToken(order.id)}`;
        hostedCheckout = await createOnlinePayCheckout({
          amountCents: Math.round(order.total * 100),
          merchantReference: order.id,
          returnUrl: signedReturnUrl,
          shopUrl: signedReturnUrl,
          customer: {
            email, firstName, lastName: rest.join(" ") || firstName || "Customer", address1: order.address.line1,
            city: order.address.suburb, state: order.address.state, postcode: order.address.postcode,
          },
          lineItems: [
            ...pricing.lines.flatMap((line) => splitLineForGateway(line).map((part) => {
              const productId = line.key.split(":")[0];
              const product = products.find((p) => p.id === productId)!;
              return {
                name: line.key.endsWith(":raffle") ? `${product.name} - Raffle Prize` : product.name,
                quantity: part.quantity,
                unitPriceCents: part.unitPriceCents,
              };
            })),
            ...[{ name: "Shipping", amount: order.shippingCost }, { name: "GST", amount: order.tax }, { name: "Membership", amount: membershipCharge }]
              .filter((item) => item.amount > 0).map((item) => ({ name: item.name, quantity: 1, unitPriceCents: Math.round(item.amount * 100) })),
          ],
        });
        await db.order.update({ where: { id: order.id }, data: { paywayTransactionId: `ONLINEPAY:${hostedCheckout.id}` } });
        return NextResponse.json({ orderId: order.id, guestToken: !order.userId && order.guestEmail ? createGuestOrderToken(order.id, order.guestEmail) : undefined, status: "redirect", checkoutUrl: hostedCheckout.url });
      } catch (error) {
        console.error("[checkout] OnlinePay checkout creation failed", error);
        if (error instanceof OnlinePayCheckoutError && error.definitelyRejected) {
          await db.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "CANCELLED" } });
          await releaseCouponReservation(order.id);
          if (input.raffleWinnerId) {
            await db.raffleWinner.updateMany({
              where: { id: input.raffleWinnerId, orderId: order.id },
              data: { status: "PENDING_CLAIM", orderId: null },
            });
          }
          let clientError = error.message;
          if (
            clientError.includes("parameter is invalid") ||
            clientError.includes("details property") ||
            clientError.includes("requests body")
          ) {
            clientError = "Payment checkout could not be initiated. Please check your contact and address details, or try again.";
          }
          return NextResponse.json({ error: clientError, retryWithNewKey: true }, { status: 422 });
        }
        if (hostedCheckout) {
          return NextResponse.json({
            orderId: order.id,
            guestToken: !order.userId && order.guestEmail ? createGuestOrderToken(order.id, order.guestEmail) : undefined,
            status: "redirect",
            checkoutUrl: hostedCheckout.url,
          });
        }
        return NextResponse.json({
          orderId: order.id,
          guestToken: !order.userId && order.guestEmail ? createGuestOrderToken(order.id, order.guestEmail) : undefined,
          status: "pending",
        });
      }
    }

    // ── Charge via PayWay ─────────────────────────────────────────────────────
    // Coupon allowance was reserved atomically with order creation. Confirmed
    // rejections release it; ambiguous outcomes retain it with the pending order.
    const customerIp =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      undefined;

    let txn;
    try {
      txn = await chargeToken({
        singleUseTokenId: input.singleUseTokenId!,
        idempotencyKey: input.idempotencyKey,
        orderNumber: order.id,
        principalAmount: total,
        customerIpAddress: customerIp,
      });
    } catch (err) {
      console.error("[checkout] PayWay charge failed", err);
      if (err instanceof PayWayApiError && err.httpStatus >= 400 && err.httpStatus < 500 && ![408, 409, 429].includes(err.httpStatus)) {
        await db.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "CANCELLED" } });
        await releaseCouponReservation(order.id);
        if (input.raffleWinnerId) {
          await db.raffleWinner.updateMany({
            where: { id: input.raffleWinnerId, orderId: order.id },
            data: { status: "PENDING_CLAIM", orderId: null },
          });
        }
        return NextResponse.json({ error: "Payment details were rejected. Please check them and try again.", retryWithNewKey: true }, { status: 422 });
      }
      // A timeout is ambiguous: never cancel or encourage another charge.
      return NextResponse.json({ orderId: order.id, guestToken: !order.userId && order.guestEmail ? createGuestOrderToken(order.id, order.guestEmail) : undefined, status: "pending" });
    }

    // Record the provider transaction as soon as it exists. If a subsequent
    // database operation or the HTTP response fails, the idempotent retry and
    // pending-payment poll can still recover this already-authorised payment.
    await db.order.update({
      where: { id: order.id },
      data: { paywayTransactionId: String(txn.transactionId) },
    });

    // ── Handle PayWay transaction status ──────────────────────────────────────
    if (txn.status === "declined" || txn.status === "suspended" || txn.status === "voided") {
      const cancelled = await db.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "CANCELLED" } });
      if (cancelled.count) {
        await releaseCouponReservation(order.id);
        if (input.raffleWinnerId) {
          await db.raffleWinner.updateMany({
            where: { id: input.raffleWinnerId, orderId: order.id },
            data: { status: "PENDING_CLAIM", orderId: null },
          });
        }
      }
      return NextResponse.json(
        {
          error: txn.responseText || "Payment declined. Please check your card details.",
          status: "declined",
          responseCode: txn.responseCode,
        },
        { status: 402 }
      );
    }

    if (txn.status === "pending") {
      // Async payment — leave as PENDING; client can poll GET /api/orders/:id
      return NextResponse.json({
        orderId: order.id,
      guestToken: !order.userId && order.guestEmail ? createGuestOrderToken(order.id, order.guestEmail) : undefined,
        transactionId: txn.transactionId,
        status: "pending",
      });
    }

    if (txn.status !== "approved" && txn.status !== "approved*") {
      return NextResponse.json({ orderId: order.id, guestToken: !order.userId && order.guestEmail ? createGuestOrderToken(order.id, order.guestEmail) : undefined, status: "pending" });
    }

    // status === "approved" | "approved*" — complete order atomically
    //
    // Coupon allowance is already reserved, so settlement only converts that
    // reservation into durable usage by clearing couponReserved.
    //
    // REL-1 fix: Stock is decremented with a WHERE stock >= quantity guard using
    // updateMany. If another concurrent order already took the last unit between
    // our pre-payment stock check and now, updateMany returns count === 0 and we
    // throw, rolling back the entire transaction. The order is then cancelled so
    // the customer receives a clear "out of stock" error rather than a silent
    // oversell.
    try {
      const settled = await db.$transaction(async (tx) => {
        const claimed = await tx.order.updateMany({
          where: { id: order.id, status: "PENDING" },
          data: {
            status: "PAID",
            paywayTransactionId: String(txn.transactionId),
            couponReserved: false,
          },
        });
        if (!claimed.count) return false;
        // ── REL-1: Atomic stock decrement with oversell guard ─────────────────
        for (const item of order.items) {
          if (item.productVariantId) {
            const updated = await tx.productVariant.updateMany({
              where: {
                id: item.productVariantId,
                stock: { gte: item.quantity }, // guard: only decrement if enough stock remains
              },
              data: { stock: { decrement: item.quantity } },
            });
            if (updated.count === 0) {
              // Find the product name for a clear error message
              const variant = await tx.productVariant.findUnique({
                where: { id: item.productVariantId },
                select: { product: { select: { name: true } } },
              });
              throw new Error(`OUT_OF_STOCK:${variant?.product.name ?? "A product"}`);
            }
          } else {
            const updated = await tx.product.updateMany({
              where: {
                id: item.productId,
                stock: { gte: item.quantity }, // guard: only decrement if enough stock remains
              },
              data: { stock: { decrement: item.quantity } },
            });
            if (updated.count === 0) {
              const product = await tx.product.findUnique({
                where: { id: item.productId },
                select: { name: true },
              });
              throw new Error(`OUT_OF_STOCK:${product?.name ?? "A product"}`);
            }
          }
        }

        await queueOrderConfirmation(tx, order.id);
        if (order.membershipAmount > 0 && order.userId) {
          await activateMembershipInTransaction(tx, { userId: order.userId, planId: order.membershipPlanId, durationDays: order.membershipDurationDays ?? undefined, amountPaid: order.membershipAmount, paywaySessionId: `order:${order.id}:membership` });
        }
        return true;
      });
      if (!settled) return NextResponse.json({ orderId: order.id, guestToken: !order.userId && order.guestEmail ? createGuestOrderToken(order.id, order.guestEmail) : undefined, status: "pending" });
      if (order.membershipAmount > 0) {
        try { revalidatePath("/admin/membership"); } catch {}
      }
    } catch (txErr) {
      const message = txErr instanceof Error ? txErr.message : "";
      if (message.startsWith("OUT_OF_STOCK:")) {
        const productName = message.replace("OUT_OF_STOCK:", "");
        // Payment was taken but we cannot fulfil — cancel order and flag for ops
        await db.$transaction(async tx => {
          const changed = await tx.order.updateMany({
            where: { id: order.id, status: "PENDING" },
            data: { status: "CANCELLED", refundRequested: true, refundReason: "Payment approved but stock unavailable; refund required" },
          });
          if (changed.count) {
            await queueRefundAction(tx, order.id);
            if (typeof releaseCouponReservationInTransaction === "function" && typeof tx.order?.findUnique === "function") {
              await releaseCouponReservationInTransaction(tx, order.id);
            }
            if (tx.raffleWinner) {
              await tx.raffleWinner.updateMany({
                where: { orderId: order.id },
                data: { status: "PENDING_CLAIM", orderId: null, claimedAt: null },
              });
            }
          }
        });
        const refund = await autoRefundCancelledOrder(order.id);
        console.error(
          `[checkout] Stock exhausted post-payment for "${productName}". Order ${order.id} cancelled. ` +
            `PayWay txn ${txn.transactionId}: ${refund === "refunded" ? "automatically refunded" : "needs manual refund"}.`
        );
        await processDueEmailJobs().catch(() => {});
        // Return a specific error so the client can show a meaningful message
        return NextResponse.json(
          {
            error: refund === "refunded"
              ? `Sorry, "${productName}" just sold out. Your payment has been refunded in full.`
              : `Sorry, "${productName}" just sold out. Payment was approved; our team has been alerted and will refund you shortly.`,
            status: "out_of_stock",
          },
          { status: 409 }
        );
      }
      // Unexpected transaction error
      console.error("[checkout] Post-payment transaction failed", txErr);
      return NextResponse.json(
        { error: "Order could not be completed. Please contact support." },
        { status: 500 }
      );
    }

    // ── Send confirmation notifications ───────────────────────────────────────
    const phone = order.user?.phone ?? order.guestPhone ?? order.address?.phone;

    after(async () => {
      if (phone) {
        await sendOrderConfirmationSms(phone, order.id, order.total).catch(() => {});
        await sendOrderWhatsApp(phone, order.id, order.total).catch(() => {});
      }
      await processDueEmailJobs().catch((err) => {
        console.error("[checkout/session] Immediate email job processing failed", err);
      });
    });

    if (input.raffleWinnerId) {
      try {
        revalidatePath("/account/raffles");
        if (raffleWinner?.raffle?.slug) {
          revalidatePath(`/raffles/${raffleWinner.raffle.slug}`);
        }
      } catch {}
    }

    return NextResponse.json({
      orderId: order.id,
      guestToken: !order.userId && order.guestEmail ? createGuestOrderToken(order.id, order.guestEmail) : undefined,
      receiptNumber: txn.receiptNumber,
      transactionId: txn.transactionId,
      status: "success",
    });
  } catch (error) {
    console.error("[POST /api/checkout/session]", error);
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2022") {
      return NextResponse.json({ error: "Checkout is temporarily unavailable while the database is updated. Please check your order before retrying." }, { status: 503 });
    }
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0].message }, { status: 400 });
    }
    Sentry.captureException(error, {
      tags: { route: "POST /api/checkout/session" },
    });
    return NextResponse.json(
      { error: "Failed to process payment. Please try again." },
      { status: 500 }
    );
  }
}
