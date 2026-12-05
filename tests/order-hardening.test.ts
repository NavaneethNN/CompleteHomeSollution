import test from "node:test";
import assert from "node:assert/strict";
import { ORDER_TRANSITIONS } from "../lib/order-state";
import { countCouponUsesForCustomer } from "../lib/coupon-reservation";
import { calculateCartPricing, splitLineForGateway } from "../lib/cart-pricing";

test("admin fulfilment transitions only move forward", () => {
  assert.deepEqual([...ORDER_TRANSITIONS.PAID], ["CONFIRMED", "PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"]);
  assert.deepEqual([...ORDER_TRANSITIONS.SHIPPED], ["OUT_FOR_DELIVERY", "DELIVERED"]);
  assert.ok(!ORDER_TRANSITIONS.SHIPPED.includes("CONFIRMED"));
  assert.ok(!ORDER_TRANSITIONS.OUT_FOR_DELIVERY.includes("SHIPPED"));
  assert.deepEqual([...ORDER_TRANSITIONS.DELIVERED], []);
});

test("per-customer coupon usage binds guests by email and accounts by user", async () => {
  const calls: unknown[] = [];
  const client = {
    userCoupon: { count: async (a: unknown) => { calls.push(["user", a]); return 2; } },
    order: { count: async (a: unknown) => { calls.push(["order", a]); return 3; } },
  } as never;
  assert.equal(await countCouponUsesForCustomer(client, "c1", "u1", "a@b.com"), 2);
  assert.equal(await countCouponUsesForCustomer(client, "c1", null, " A@B.com "), 3);
  assert.equal(await countCouponUsesForCustomer(client, "c1", null, undefined), 0);
  assert.deepEqual(calls[1], ["order", { where: { couponId: "c1", guestEmail: "a@b.com", status: { notIn: ["CANCELLED"] } } }]);
});

test("stored item rows sum exactly to the discounted subtotal", () => {
  const pricing = calculateCartPricing(
    [{ key: "p:base", unitPriceCents: 3333, quantity: 3, eligible: true }],
    { type: "FIXED", value: 0.01 }
  );
  const rows = pricing.lines.flatMap((line) => splitLineForGateway(line));
  assert.equal(rows.reduce((sum, r) => sum + r.quantity * r.unitPriceCents, 0), pricing.subtotalCents);
  assert.equal(rows.reduce((sum, r) => sum + r.quantity, 0), 3);
});
