import test from "node:test";
import assert from "node:assert/strict";
import { canSafelyAbandonPendingOrder } from "../lib/pending-order";

test("orders without a provider reference can be abandoned", async () => {
  assert.equal(await canSafelyAbandonPendingOrder({ paywayTransactionId: null }), true);
});

test("PayWay-referenced pending orders are never abandoned by timeout", async () => {
  assert.equal(await canSafelyAbandonPendingOrder({ paywayTransactionId: "123456" }), false);
});

test("OnlinePay orders are abandoned only when the provider shows no successful payment", async (t) => {
  const env = { ONLINEPAY_USER_UID: "u", ONLINEPAY_API_KEY: "k" };
  for (const [k, v] of Object.entries(env)) { const old = process.env[k]; process.env[k] = v; t.after(() => { if (old === undefined) delete process.env[k]; else process.env[k] = old; }); }
  const respond = (body: unknown, ok = true) => t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 }));

  respond({ id: "checkout-12345", events: [{ type: "TRANSACTION_SUCCESS" }] });
  assert.equal(await canSafelyAbandonPendingOrder({ paywayTransactionId: "ONLINEPAY:checkout-12345" }), false);

  respond({ id: "checkout-12345", status: "CREATED", events: [] });
  assert.equal(await canSafelyAbandonPendingOrder({ paywayTransactionId: "ONLINEPAY:checkout-12345" }), true);

  respond({}, false); // lookup failure must fail safe
  assert.equal(await canSafelyAbandonPendingOrder({ paywayTransactionId: "ONLINEPAY:checkout-12345" }), false);
});
