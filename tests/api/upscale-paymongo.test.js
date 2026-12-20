import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { jsonRequest, okRateLimit } from "../helpers/routeTestUtils.js";

const db = { auth: { getUser: vi.fn() }, from: vi.fn(), rpc: vi.fn() };
const sendEmail = vi.fn();
vi.mock("@/lib/supabase", () => ({ adminSupabase: db }));
vi.mock("@/lib/rateLimit", () => ({ enforceRateLimit: okRateLimit() }));
vi.mock("@/lib/email", () => ({ sendEmail }));

const order = {
  id: "test-order", user_id: "test-user", email: "test@example.test", plan: "upscalepilot",
  credits: 10, amount: 8900, currency: "PHP", paymongo_payment_intent_id: "pi_test",
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PAYMONGO_SECRET_KEY", "checkout-test-only");
  vi.stubEnv("PAYMONGO_WEBHOOK_SECRET", "webhook-test-only");
  db.auth.getUser.mockResolvedValue({ data: { user: { id: order.user_id, email: order.email } }, error: null });
  sendEmail.mockResolvedValue({ success: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("binds the ₱89 QR Ph order to its intent before exposing the QR", async () => {
  const query = {
    insert: vi.fn(() => query), select: () => query, eq: () => query,
    update: vi.fn(() => query), single: async () => ({ data: order, error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
  };
  db.from.mockReturnValue(query);
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: { id: "pi_test", attributes: { client_key: "test-client" } } }))
    .mockResolvedValueOnce(Response.json({ data: { id: "pm_test" } }))
    .mockImplementationOnce(async () => {
      expect(query.update).toHaveBeenCalledWith({ paymongo_payment_intent_id: "pi_test", paymongo_payment_method_id: "pm_test" });
      return Response.json({ data: { attributes: { next_action: { code: { image_url: "data:image/png;base64,test" } } } } });
    });
  vi.stubGlobal("fetch", fetch);
  const { POST } = await import("@/app/api/payments/paymongo/checkout/route.js");
  const response = await POST(jsonRequest({ plan: "upscalepilot" }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ amount: 8900, currency: "PHP", localPaymentId: order.id });
  expect(query.insert).toHaveBeenCalledWith(expect.objectContaining({ plan: "upscalepilot", credits: 10, amount: 8900, user_id: order.user_id }));
  expect(JSON.parse(fetch.mock.calls[0][1].body).data.attributes)
    .toMatchObject({ amount: 8900, currency: "PHP", payment_method_allowed: ["qrph"] });
});

it("does not open an Upscale checkout until the wallet schema is available", async () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ error: { code: "PGRST205" } }) };
  db.from.mockReturnValue(query);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { POST } = await import("@/app/api/payments/paymongo/checkout/route.js");
  expect((await POST(jsonRequest({ plan: "upscalepilot" }))).status).toBe(503);
  expect(fetch).not.toHaveBeenCalled();
});

it("fulfills a confirmed payment in the Upscale wallet and sends one receipt on replay", async () => {
  const query = { select: () => query, eq: () => query, single: async () => ({ data: order, error: null }) };
  db.from.mockReturnValue(query);
  db.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false });
  const body = JSON.stringify({ data: { attributes: { type: "payment.paid", data: {
    id: "pay_test", attributes: { amount: 8900, currency: "PHP", payment_intent_id: "pi_test", metadata: { local_payment_id: order.id } },
  } } } });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", "webhook-test-only").update(`${timestamp}.${body}`).digest("hex");
  const request = () => new Request("http://localhost/api/payments/paymongo/webhook", {
    method: "POST", headers: { "paymongo-signature": `t=${timestamp},te=${signature}` }, body,
  });
  const { POST } = await import("@/app/api/payments/paymongo/webhook/route.js");
  expect((await POST(request())).status).toBe(200);
  expect((await POST(request())).status).toBe(200);
  expect(db.rpc.mock.calls).toEqual(Array.from({ length: 2 }, () => ["grant_paymongo_upscale_credits", {
    payment_row_id: order.id, provider_payment_id: "pay_test", provider_intent_id: "pi_test", paid_amount: 8900, paid_currency: "PHP",
  }]));
  expect(sendEmail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ data: expect.objectContaining({ upscale: true, credits: 10 }) }));
});
