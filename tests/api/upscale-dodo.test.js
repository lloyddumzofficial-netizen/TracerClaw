import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), email: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ adminSupabase: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock("@/lib/email", () => ({ sendEmail: mocks.email }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { fulfillDodoPayment } from "@/server/payments/dodoFulfillment";

const order = { id: "local-upscale", user_id: "user-1", email: "test@example.test", plan: "upscaleplus", credits: 25,
  amount: 549, currency: "USD", catalog_version: "upscale_v1", provider_product_id: "upscale-product",
  dodo_checkout_session_id: "session-1" };
const payment = { payment_id: "pay-1", checkout_session_id: "session-1", status: "succeeded", total_amount: 549, currency: "USD",
  metadata: { local_payment_id: order.id, user_id: order.user_id, plan: order.plan, credits: "25" },
  product_cart: [{ product_id: order.provider_product_id, quantity: 1 }] };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ data: [{ granted: true, granted_credits: 25 }], error: null });
  mocks.email.mockResolvedValue({ success: true });
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { balance: 25 } }) };
  mocks.from.mockReturnValue(query);
});

it("credits the separate Upscale wallet after verifying the Dodo product and sends an Upscale receipt", async () => {
  const result = await fulfillDodoPayment({ payment, localPayment: order, source: "test" });
  expect(result).toMatchObject({ status: "paid", wallet: "upscale", credits: 25, balance: 25 });
  expect(mocks.rpc).toHaveBeenCalledWith("grant_dodo_upscale_credits", expect.objectContaining({
    payment_row_id: order.id, paid_amount: 549, paid_currency: "USD",
  }));
  expect(mocks.from).toHaveBeenCalledExactlyOnceWith("upscale_credit_balances");
  expect(mocks.email).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ upscale: true, credits: 25 }) }));
});

it("rejects a mismatched Upscale product before granting credits", async () => {
  const invalid = { ...payment, product_cart: [{ product_id: "claw-product", quantity: 1 }] };
  await expect(fulfillDodoPayment({ payment: invalid, localPayment: order, source: "test" })).rejects.toThrow(/product/);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
